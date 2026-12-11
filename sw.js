/*
 * Service Worker — 訪問済みリソースのランタイムキャッシュ
 *
 * 方針:
 *  - HTML(ナビゲーション)     : ネットワーク優先 → 失敗時キャッシュ(オフライン)
 *  - 自オリジンの静的資産/CDN : stale-while-revalidate（即時表示＋裏で更新）
 *  - 地図タイル / 各種API     : キャッシュしない（ToS・鮮度配慮で素通し）
 *
 * 更新方法: デプロイ時に下の VERSION を上げると旧キャッシュを破棄して入れ替わる。
 *   index.html と app.js を一緒に変えたときは必ず上げる。HTML はネットワーク優先だが app.js は
 *   stale-while-revalidate なので、上げないとデプロイ後の最初の1回は「新しい HTML＋古い app.js」で動く
 *   （2026-09-11、シートの段の変更で一覧が画面より長くなり閉じられなくなった）。
 *   上げても、切り替わる前の1回は旧 Service Worker が古い app.js を返し得るので、
 *   HTML 側も古い app.js で壊れない形にしておく（index.html の #nearby-panel の max-height）。
 */
const VERSION = 'v53';  // 版ごとに何を変えたかは git log -p sw.js で追う（v6〜v25 の一覧はここに書いていた）
const STATIC_CACHE  = `static-${VERSION}`;
const RUNTIME_CACHE = `runtime-${VERSION}`;

// オフライン時のナビゲーション用に最低限プリキャッシュ
/* app.js は本体そのもの。index.html だけあっても地図が出ないので、
   オフライン初回でも動くようプリキャッシュに含める。 */
const PRECACHE = ['./', './index.html', './app.js', './manifest.json'];

// キャッシュ対象に含めてよいCDN（ライブラリのみ）
const CACHEABLE_CDN = ['https://unpkg.com/'];

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then((cache) => cache.addAll(PRECACHE))
            .catch(() => { /* オフライン等で失敗してもインストールは継続 */ })
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(
            keys.filter((k) => !k.endsWith(VERSION)).map((k) => caches.delete(k))
        );
    })());
});

function isCacheable(request, url) {
    if (request.method !== 'GET') return false;
    /* 同期API は素通し。ここを stale-while-revalidate に入れると、GET /api/state が
       1回前の応答（別の端末・別のセッションのこともある）を返し、古い内容を取り込む。 */
    if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) return false;
    if (url.origin === self.location.origin) return true;            // 自オリジン資産
    return CACHEABLE_CDN.some((prefix) => url.href.startsWith(prefix)); // 許可CDNのみ
}

self.addEventListener('fetch', (event) => {
    const request = event.request;
    const url = new URL(request.url);

    // HTML（ページ遷移）: ネットワーク優先、失敗時はキャッシュからオフライン表示
    if (request.mode === 'navigate') {
        /* './index.html' に入れてよいのは地図のページ（/ と /index.html）だけ。
           メニューの家臣団は retainers/index.html を iframe で開き、それもナビゲーションとして
           ここへ来る。区別しないと地図の index.html が家臣団のページで上書きされ、
           オフラインで地図を開くと家臣団が出る。地図以外のページは自分の URL で保存し、
           オフライン時も自分の保存分だけを返す（地図の index.html を代わりに返さない）。 */
        const scopePath = new URL(self.registration.scope).pathname;
        const isMapPage = url.origin === self.location.origin &&
            (url.pathname === scopePath || url.pathname === scopePath + 'index.html');
        event.respondWith(
            fetch(request)
                .then((response) => {
                    if (isMapPage || (response && response.ok)) {
                        const copy = response.clone();
                        caches.open(STATIC_CACHE)
                            .then((cache) => cache.put(isMapPage ? './index.html' : request, copy))
                            .catch(() => {});
                    }
                    return response;
                })
                .catch(() => isMapPage
                    ? caches.match('./index.html').then((r) => r || caches.match('./'))
                    : caches.match(request).then((r) => r || Response.error()))
        );
        return;
    }

    // タイル・API等は素通し（キャッシュしない）
    if (!isCacheable(request, url)) return;

    /* 地図の本体 app.js はネットワーク優先（オフライン時だけキャッシュ）。
       HTML と同じ版で揃うので、Service Worker が入れ替わっても画面を読み直す必要がない
       （以前は stale-while-revalidate のため、デプロイ後の最初の1回は古い app.js で動き、
        入れ替わりのたびに index.html 側が画面を読み直していた）。 */
    const scopePath = new URL(self.registration.scope).pathname;
    if (url.origin === self.location.origin && url.pathname === scopePath + 'app.js') {
        event.respondWith((async () => {
            const cache = await caches.open(RUNTIME_CACHE);
            try {
                const response = await fetch(request, { cache: 'no-cache' });
                if (response && response.ok) cache.put(request, response.clone());
                return response;
            } catch (e) {
                return (await cache.match(request)) || (await caches.match(request))
                    || new Response('', { status: 504, statusText: 'offline' });
            }
        })());
        return;
    }

    // 静的資産/CDN: stale-while-revalidate
    event.respondWith((async () => {
        const cache = await caches.open(RUNTIME_CACHE);
        const cached = await cache.match(request);
        const network = fetch(request)
            .then((response) => {
                if (response && response.ok) cache.put(request, response.clone());
                return response;
            })
            .catch(() => null);
        return cached || (await network) || new Response('', { status: 504, statusText: 'offline' });
    })());
});
