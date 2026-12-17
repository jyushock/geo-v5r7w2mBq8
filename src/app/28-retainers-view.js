    /* ══ 武将図鑑ビュー ════════════════════════════════════════════════════
       中身は zukan/index.html（家臣団のデータは retainers/data.js。取得ツールは D:\work\SamuraiRetainers）を iframe で出す。
       地図のページを離れずにメニューの中で開くので、閉じても地図・検索・メニューの状態は残る
       （別ページに移ると、戻ったときに castle.js などを読み直し、ホーム画面アプリでは戻る手段も無い）。
       iframe は初めて開いたときに作り、閉じても消さない。データ（data.js 5.8MB）を開くたびに
       読み直さないためで、選んだ家・年・検索語も次に開いたときにそのまま残る。 */
    /* 'zukan/index.html' ではなくフォルダで指す。本番（Cloudflare Workers の静的配信）は
       /zukan/index.html を /zukan/ へ 307 で転送し、sw.js は転送先の URL で保存するため、
       index.html で指すとオフライン時に保存分が見つからない（2026-09-12 に本番で確認） */
    const RETAINERS_URL = 'zukan/';
    function showRetainersView() {
        resetPanelBottom();
        document.getElementById('nearby-main-view').style.display = 'none';
        document.getElementById('nearby-settings-view').classList.remove('open');
        document.getElementById('nearby-retainers-view').classList.add('open');
    }
    function openRetainersView() {
        const wrap = document.getElementById('retainers-frame-wrap');
        if (!wrap) return;
        if (!wrap.querySelector('iframe')) {
            const frame = document.createElement('iframe');
            frame.src = RETAINERS_URL;
            frame.title = '武将図鑑';
            wrap.appendChild(frame);
        }
        showRetainersView();
    }

    /* ══ 武将図鑑の「ゆかりの地」から城へ飛ぶ ═══════════════════════════════
       図鑑（iframe。同じオリジン）のゆかりの地は [種別, 名前, 住所, 説明] の文字列だけで、座標も城の
       IDも持たない。そこで地図側の城データ（loadedData.castle）と名前で照合する。
        ・名前は NFKC にそろえ、「（別名）」は本名と別名の両方を候補にし、末尾の「城跡・城址」は
          「城」に、「館跡」などの「跡・址」は外す
        ・同名の城は多い（高山城など）ので、図鑑の住所の都道府県で絞り、なお複数なら都道府県の
          続きの共通する長さが他より長い（2字以上）ものを採る
        ・住所に都道府県が書かれているのに地図側の県が違うものは、同名の別の城なので採らない。
          決まらないものは null を返し、図鑑側はアイコンを出さない（違う城へ飛ぶよりは出さない）
       実データ（SengokuBukan の武将図鑑データ.json）の城・館・陣屋の行 2,081 件のうち 1,218 件が決まる。 */
    const ZUKAN_PREF_RE = /^(北海道|東京都|京都府|大阪府|.{2,3}県)/;
    let zukanCastleIdx = null;     // { n: 城の件数, map: 正規化した名前 → featIdx[] }
    function zukanNorm(s) { return String(s || '').normalize('NFKC').replace(/\s+/g, ''); }
    function zukanCastleIndex() {
        const feats = loadedData.castle && loadedData.castle.features;
        if (!feats) return null;
        if (zukanCastleIdx && zukanCastleIdx.n === feats.length) return zukanCastleIdx.map;
        const map = new Map();
        feats.forEach((f, i) => {
            const p = f.properties || {};
            for (const nm of [p.name, ...(p.aliases || [])]) {
                const k = zukanNorm(nm);
                if (!k) continue;
                const a = map.get(k);
                if (!a) map.set(k, [i]); else if (!a.includes(i)) a.push(i);
            }
        });
        zukanCastleIdx = { n: feats.length, map };
        return map;
    }
    function zukanNameVariants(name) {
        const n = zukanNorm(name);
        const parts = [n.replace(/\([^)]*\)/g, ''), ...[...n.matchAll(/\(([^)]*)\)/g)].map(m => m[1])];
        const out = [];
        for (const s of parts) {
            if (!s) continue;
            out.push(s);
            out.push(s.replace(/(城跡|城址|跡|址)$/, m => m.startsWith('城') ? '城' : ''));
        }
        return out.filter((v, i) => v && out.indexOf(v) === i);
    }
    // 戻り値は featIdx（loadedData.castle.features の添字）。決まらなければ -1
    function zukanFindCastle(name, addr) {
        const map = zukanCastleIndex();
        if (!map) return -1;
        const feats = loadedData.castle.features;
        const a = zukanNorm(addr);
        const pm = a.match(ZUKAN_PREF_RE);
        const pref = pm ? pm[1] : '';
        const rest = pm ? a.slice(pref.length) : '';
        const addrOf = i => String(feats[i].properties.address || feats[i].properties.prefecture || '');
        const lcp = (x, y) => { let k = 0; while (k < x.length && k < y.length && x[k] === y[k]) k++; return k; };
        for (const v of zukanNameVariants(name)) {
            let c = map.get(v) || [];
            if (pref) c = c.filter(i => addrOf(i).startsWith(pref));
            if (c.length === 1) return c[0];
            if (c.length > 1 && pref) {
                const sc = c.map(i => [lcp(addrOf(i).slice(pref.length), rest), i]).sort((x, y) => y[0] - x[0]);
                if (sc[0][0] >= 2 && sc[0][0] > sc[1][0]) return sc[0][1];
            }
        }
        return -1;
    }
    // 図鑑が行ごとに呼ぶ。アイコンの色（日本100名城などで変わる）と一緒に返す
    function zukanCastleLink(name, addr) {
        const i = zukanFindCastle(name, addr);
        if (i < 0) return null;
        const p = loadedData.castle.features[i].properties;
        return { i, color: getItemColor({ type: 'castle', properties: p }) };
    }
    /* 図鑑から城へ飛ぶ。一覧から城へ飛ぶ（lordsJumpToCastle）と同じ扱いで、情報シートの先頭に
       「図鑑へ戻る」導線を挿す。戻すときは図鑑の iframe を作り直さない（openRetainersView は既にある
       iframe を出すだけ）ので、開いていた武将・スクロール位置はそのまま残る。 */
    function zukanJumpToCastle(featIdx, who) {
        const f = loadedData.castle.features[featIdx];
        if (!f) return;
        const c = f.geometry.coordinates.slice();
        const p = f.properties;
        const label = p.name || '城';
        saveListReturnCamera();
        closeNearby();
        if (trackingMode > 0) {
            trackingMode = 0;
            stopRafLoop();
            updateGeolocateButton();
        }
        const zoom = landingZoom(c[0], c[1]);
        histSetPending(label, 'pin', { objType: 'castle', objProps: p }, { coords: c, zoom });
        map.easeTo({ center: c, zoom, bearing: 0, pitch: 0, duration: 550, essential: true });
        setTimeout(() => {
            openObjSheet('castle', label, p, c[0], c[1]);
            const body = document.getElementById('obj-sheet-body');
            if (!body || body.querySelector('.os-lords-back')) return;
            const div = document.createElement('div');
            div.className = 'os-lords-back';
            div.textContent = who ? `↩ 「${who}」の武将図鑑に戻る` : '↩ 武将図鑑に戻る';
            div.onclick = () => { closeObjSheet(); restoreListReturnCamera(); openNearbyPanel(); openRetainersView(); };
            body.insertBefore(div, body.firstChild);
        }, 300);
    }

    /* 一覧に出す行。searchIndex（到着済みデータ）から、マークが付いていて表示中のものを拾う。
       設定で消した種別・食べログの部門はここでも出さない（設定が土台という決まりに揃える）。 */
    function favCollect(ignoreObjFilter) {
        const rows = [];
        const active = favActiveSlots();
        if (!active.length || !Object.keys(favStore.items).length) return rows;
        const center = favState.center || getSearchCenter();
        for (const item of searchIndex) {
            // 書き出しだけは設定を素通りできる。登録した地点が黙って落ちるのを避けるため
            if (!ignoreObjFilter) {
                const fk = FAV_TYPE_FILTER[item.type];
                if (fk && filterState[fk] === false) continue;
                if (item.type === 'shop' && !genreVisible(shopGenreBase((item.properties || {}).category))) continue;
            }
            const c = item.coords || [];
            const key = favKeyOf(item.type, item.properties, c[0], c[1]);
            const rec = key ? favStore.items[key] : null;
            if (!rec) continue;
            const mk = rec.mk.filter(n => active.includes(n));
            if (!mk.length) continue;
            rows.push({ item, key, mk, at: rec.at || 0,
                        dist: calcDist(center.lat, center.lng, c[1], c[0]) });
        }
        return rows;
    }
    function favDateText(at) {
        if (!at) return '';
        const d = new Date(at);
        return `${d.getMonth() + 1}/${d.getDate()}`;
    }
    function setFavSort(s) {
        favState.sort = s;
        document.querySelectorAll('#nearby-fav-view .lords-chip[data-fs]').forEach(b => {
            b.setAttribute('aria-pressed', String(b.dataset.fs === s));
        });
        renderFavItems();
    }
    function onFavSearchInput(v) {
        favState.q = v;
        setSearchClearVisible('fav-item-search', v);
        renderFavItems();
    }
    function clearFavSearch() {
        const el = document.getElementById('fav-item-search');
        el.value = '';
        onFavSearchInput('');
        el.focus();
    }
    /* 一覧の行のタップと長押し。指が動いたらタップとして扱わない。
       設定の種別や県ページの集計帯で使っている bindTypeToggle は、送らない帯の上に置く前提で
       移動を見ていないため、縦に送る一覧でそのまま使うと、送っただけで飛んでしまう。 */
    function bindFavRow(el, onTap, onLongPress) {
        let timer = null, fired = false, moved = false, touched = false, sx = 0, sy = 0;
        const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
        const start = (x, y) => {
            fired = false; moved = false; sx = x; sy = y;
            timer = setTimeout(() => { timer = null; fired = true; onLongPress(); }, 500);
        };
        const move = (x, y) => {
            if (Math.abs(x - sx) > 8 || Math.abs(y - sy) > 8) { moved = true; cancel(); }
        };
        const end = () => { cancel(); if (fired || moved) { fired = false; return; } onTap(); };
        el.addEventListener('touchstart', e => { const t = e.touches[0]; start(t.clientX, t.clientY); }, { passive: true });
        el.addEventListener('touchmove', e => { const t = e.touches[0]; move(t.clientX, t.clientY); }, { passive: true });
        el.addEventListener('touchcancel', () => { cancel(); moved = true; });
        // タッチのあとに合成されるマウスイベントで二重に反応しないよう、直後の mouse は捨てる
        el.addEventListener('touchend', () => { touched = true; setTimeout(() => { touched = false; }, 600); end(); });
        el.addEventListener('mousedown', e => { if (e.button === 0 && !touched) start(e.clientX, e.clientY); });
        el.addEventListener('mousemove', e => { if (timer) move(e.clientX, e.clientY); });
        el.addEventListener('mouseup', e => { if (e.button === 0 && !touched) end(); });
        el.addEventListener('mouseleave', cancel);
        el.addEventListener('contextmenu', e => e.preventDefault());   // 長押しのメニューを出さない
    }
    /* 枠のチップと検索語の絞り込み。一覧と書き出しが同じ結果になるよう1か所に置く
       （書き出しは「いま見えている一覧をそのまま出す」という約束で作ってある）。 */
    function favApplyChipFilter(rows) {
        const q = normalizeForSearch((favState.q || '').trim());
        if (favState.kind !== 'all') rows = rows.filter(r => r.mk.includes(Number(favState.kind)));
        if (q) rows = rows.filter(r => itemMatchesQ(r.item, q));
        return rows;
    }
    /* 並べ替えチップの選択で並べる。一覧と書き出しが同じ順序になるよう1か所に置く
       （書き出しは「いま見えている一覧をそのまま出す」という約束で作ってある）。
       「オブジェクト表示」を素通りさせた行も dist / at を持っているので、
       書き出し専用に増えた行だけ順序から外れることはない。 */
    const FAV_SORT_LABEL = { at: '追加順', dist: '近い順', type: '種別順', name: '名前順' };
    function favSortRows(rows) {
        const byName = (a, b) => itemDisplayName(a.item).localeCompare(itemDisplayName(b.item), 'ja');
        if (favState.sort === 'dist') rows.sort((a, b) => a.dist - b.dist);
        else if (favState.sort === 'name') rows.sort(byName);
        else if (favState.sort === 'type') {
            const order = PREF_TYPES.map(t => t.type);
            rows.sort((a, b) => order.indexOf(a.item.type) - order.indexOf(b.item.type)
                || castleGenreRank(a.item.properties || {}) - castleGenreRank(b.item.properties || {})
                || byName(a, b));
        } else rows.sort((a, b) => b.at - a.at || byName(a, b));   // 追加順は新しいものが上
        return rows;
    }
