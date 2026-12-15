    /* Google マップの下地（Maps JavaScript API）。PenguinGNSS の google.js で実績のある作りを移した。
       作り: ピン・追従・向きなどの描画は MapLibre のまま。Google の地図を MapLibre の地図の「真下」に敷き、
       MapLibre 側は何も描かず（透明）、カメラ（中心・拡大率・向き・傾き）を毎コマ Google 側へ写す。
       指で動かすのは MapLibre 側だけで、Google 側は動かされるだけ（gestureHandling: none）。

       数え方（公式 FAQ）: 地図を 1 個表示するごとに地図の読み込み 1 回。表示した後に動かしても増えない。
       月 10,000 回までが無料枠。止めるのは Google 側の割り当て（Map loads per day）で、アプリでは数えない。

       キーとマップ ID は端末の localStorage にだけ置く（googleMapKey / googleMapId）。
       storeSet を通さない（STORE_KEYS に入れない）のは、サーバー同期とバックアップに載せないため。
       ソースにも書かない。キー側で HTTP リファラと API（Maps JavaScript API）の制限をかけること。

       傾き・回転（ベクター地図のとき）: 画面の見え方を Google と MapLibre で揃える。
         - Google のベクター地図の画角は縦 25°（deck.gl の modules/google-maps の値。公式ページに記載は無い）。
           MapLibre の既定は 36.87° なので、25° 相当に合わせる
         - 傾きの上限は Google の表（ズーム 10 以下で 30°、14 で 45°、15 で 60°、15.5 以上で 67.5°）に従う
         - 向き追従で現在地を下へ寄せる余白（padding）は、MapLibre では「画面の中心をずらした射影」になる。
           Google には無いので、Google の地図の枠をその中心まわりに大きく取って揃える（はみ出しは隠れる）
       ベクター地図でないとき（マップ ID なしで描画がラスターになったとき）は回転も傾きも使えないので、
       北が上・平面のまま固定する。 */
    const GoogleBase = (() => {
        const KEY_STORE = 'googleMapKey', ID_STORE = 'googleMapId';
        const LOAD_TIMEOUT = 15000;
        const FOV = 25;           // Google のベクター地図の縦の画角（度）
        const MAX_PITCH = 60;     // MapLibre で 60° を超える傾きは実験的（公式）。ここでは 60° までしか使わない
        const tiltLimit = zoom => zoom <= 10 ? 30 : zoom <= 14 ? 30 + 3.75 * (zoom - 10) : Math.min(67.5, 45 + 15 * (zoom - 14));

        const get = k => { try { return (localStorage.getItem(k) || '').trim(); } catch { return ''; } };
        const set = (k, v) => { try { localStorage.setItem(k, String(v || '').trim()); } catch (e) { console.warn('[google]', e); } };
        const config = () => ({ key: get(KEY_STORE), mapId: get(ID_STORE) });
        const setConfig = next => {
            if ('key' in next) set(KEY_STORE, next.key);
            if ('mapId' in next) set(ID_STORE, next.mapId);
        };
        const ready = () => !!get(KEY_STORE);
        // 地図の種類が Google で、キーがあるときだけ使う（キーが無い端末へ同期で届いても、下地は OFM のまま）
        const wanted = () => storeGet('mapTileSource') === 'google' && ready();

        let apiPromise = null, authFailed = false;
        const e = { g: null, el: null, vector: false, creating: false, raf: 0, box: '', locked: false };

        const tell = m => showToast(m);

        // 使えないとき（キーが使えない）は OpenFreeMap に戻して読み直す。選び直しの保存は同期に載る（端末ごとの項目）
        function giveUp(message) {
            tell(message);
            storeSet('mapTileSource', 'openfreemap');
            setTimeout(() => location.reload(), 1800);
        }

        function loadApi(key) {
            if (apiPromise) return apiPromise;
            apiPromise = new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Google マップの読み込みがタイムアウトしました')), LOAD_TIMEOUT);
                window.gm_authFailure = () => { authFailed = true; giveUp('Google マップの API キーが使えません。設定を確かめてください'); };
                window.__geoGoogleReady = async () => {
                    try {
                        await google.maps.importLibrary('maps');
                        clearTimeout(timer);
                        resolve();
                    } catch (err) { clearTimeout(timer); reject(err); }
                };
                const s = document.createElement('script');
                s.async = true;
                s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&language=ja&region=JP&callback=__geoGoogleReady`;
                s.onerror = () => { clearTimeout(timer); reject(new Error('Google マップを読み込めません（通信を確かめてください）')); };
                document.head.appendChild(s);
            });
            apiPromise.catch(() => { apiPromise = null; });
            return apiPromise;
        }

        // Google の地図の枠。変わったときだけ触る（触ると Google が作り直す）
        function place(left, top, width, height) {
            const box = [left, top, width, height].map(v => Math.round(v * 100) / 100).join(',');
            if (box === e.box) return;
            e.box = box;
            Object.assign(e.el.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, right: 'auto', bottom: 'auto' });
        }

        // MapLibre のカメラを Google へ写す
        function sync() {
            e.raf = 0;
            if (!e.g) return;
            const c = map.getContainer(), w = c.clientWidth, h = c.clientHeight;
            if (!w || !h) return;
            const zoom = map.getZoom() + 1;   // MapLibre の世界は 512px、Google は 256px
            let camera;
            if (!e.vector) {
                place(0, 0, w, h);
                if (map.getMaxPitch() !== 0) map.setMaxPitch(0);
                const at = map.unproject([w / 2, h / 2]);
                camera = { center: { lat: at.lat, lng: at.lng }, zoom };
            } else {
                // MapLibre の射影の中心（余白で画面の中心からずれる）を Google の枠の中心にする
                const p = map.getPadding();
                const cx = (p.left + w - p.right) / 2, cy = (p.top + h - p.bottom) / 2;
                const W = Math.max(w, 2 * Math.max(cx, w - cx)), H = Math.max(h, 2 * Math.max(cy, h - cy));
                place(cx - W / 2, cy - H / 2, W, H);
                // 画角は Google の枠の高さ H に対して 25°。MapLibre は地図の高さ h に対して決まるので、焦点距離が同じになるよう合わせる
                const fov = 2 * Math.atan(h * Math.tan(FOV * Math.PI / 360) / H) * 180 / Math.PI;
                if (Math.abs(map.getVerticalFieldOfView() - fov) > 0.01) map.setVerticalFieldOfView(fov);
                // 傾きの上限（ズームで変わる）は毎コマここで当てる（maxPitch に入れると、ズームと傾きを同時に変える動きで古い上限が残る）
                if (map.getMaxPitch() !== MAX_PITCH) map.setMaxPitch(MAX_PITCH);
                const limit = tiltLimit(zoom);
                if (map.getPitch() > limit + 0.01) map.setPitch(limit);
                const at = map.getCenter();
                camera = { center: { lat: at.lat, lng: at.lng }, zoom, heading: (map.getBearing() % 360 + 360) % 360, tilt: Math.min(map.getPitch(), limit) };
            }
            if (typeof e.g.moveCamera === 'function') e.g.moveCamera(camera);
            else e.g.setOptions(camera);
        }
        const schedule = () => { if (e.g && !e.raf) e.raf = requestAnimationFrame(sync); };

        async function create() {
            if (e.g || e.creating) return;
            const c = map.getContainer();
            if (!c.clientWidth || !c.clientHeight) return;   // 隠れている地図には敷かない（読み込みの回数が増える）
            const cfg = config();
            e.creating = true;
            try {
                await loadApi(cfg.key);
            } catch (err) {
                // 通信できないだけなら種類は戻さない（地下などで一時的に切れる）。ピンは地図なしで出る
                e.creating = false;
                return tell(err.message);
            }
            e.creating = false;
            if (e.g || authFailed) return;

            const el = document.createElement('div');
            el.className = 'geo-gbase';
            c.insertBefore(el, c.firstChild);
            const at = map.getCenter();
            e.el = el; e.box = '';
            e.g = new google.maps.Map(el, {
                center: { lat: at.lat, lng: at.lng },
                zoom: map.getZoom() + 1,
                disableDefaultUI: true,
                gestureHandling: 'none',
                keyboardShortcuts: false,
                clickableIcons: false,
                isFractionalZoomEnabled: true,
                mapId: cfg.mapId || 'DEMO_MAP_ID',
                renderingType: google.maps.RenderingType.VECTOR,
            });
            // ベクター地図と分かるまでは、回さず傾けない
            e.vector = false;
            map.setMaxPitch(0);
            if (map.getPitch()) map.setPitch(0);
            e.lock = () => { if (!e.vector && map.getBearing()) map.setBearing(0); };
            map.on('rotate', e.lock);
            e.locked = true;
            e.lock();
            google.maps.event.addListenerOnce(e.g, 'idle', () => {
                const type = typeof e.g.getRenderingType === 'function' ? e.g.getRenderingType() : '';
                e.vector = type === google.maps.RenderingType.VECTOR && typeof map.setVerticalFieldOfView === 'function';
                if (!e.vector) tell('この地図は回せず傾けられません（北が上のまま）。設定でマップ ID を入れると使えます');
                if (e.locked && e.vector) { map.off('rotate', e.lock); e.locked = false; }
                sync();
            });
            sync();
        }

        function bind() {
            map.on('move', schedule);
            map.on('resize', () => { create(); schedule(); });
            new ResizeObserver(() => create()).observe(map.getContainer());
            create();
        }
        return { bind, config, setConfig, ready, wanted };
    })();
    if (GoogleBase.wanted()) GoogleBase.bind();
