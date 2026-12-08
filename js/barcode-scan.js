// 📷 用手機相機掃條碼（規格 0.6 庫存 7d 掃條碼，2026/12/8）。
//   BarcodeScan.open({ title, onCode(code, scan) }) → scan：{ close, pause, resume, setHandler, flash, foot }
//   - 相機一直開著連續掃；同一個條碼 1.5 秒內不重複（一直對著不會一直加）。
//   - Android Chrome 用內建的 BarcodeDetector；iPhone 等沒有的，第一次從 jsDelivr 載入 barcode-detector（zxing-wasm）。
//   - 畫面加在 <body> 最外層（收銀頁重畫也不會不見）；換頁自動關。
//   BarcodeScan.labels(el, items) → 用 JsBarcode 畫 Code 128 貼紙（🏷️ 印條碼貼紙）。
(function () {
  'use strict';

  const esc = Fmt.esc;
  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'];
  const PONYFILL = 'https://cdn.jsdelivr.net/npm/barcode-detector@3.2.5/dist/es/ponyfill.js';
  const JSBARCODE = 'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js';
  const SAME_GAP = 1500;

  let detectorP = null;
  function getDetector() {
    if (!detectorP) {
      detectorP = (async () => {
        if ('BarcodeDetector' in window) {
          try {
            const ok = await window.BarcodeDetector.getSupportedFormats();
            const fm = FORMATS.filter((f) => ok.indexOf(f) !== -1);
            if (fm.indexOf('ean_13') !== -1 && fm.indexOf('code_128') !== -1) return new window.BarcodeDetector({ formats: fm });
          } catch (e) { /* 內建的不能用，改載入 */ }
        }
        const mod = await import(PONYFILL);
        return new mod.BarcodeDetector({ formats: FORMATS });
      })();
      detectorP.catch(() => { detectorP = null; });
    }
    return detectorP;
  }

  // 嗶一聲（要在按鈕按下時先建好 AudioContext，iPhone 才有聲音）
  let audio = null;
  function beep(ok) {
    try {
      if (!audio) return;
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = ok ? 1760 : 330;
      o.type = ok ? 'sine' : 'square';
      g.gain.value = 0.12;
      o.connect(g); g.connect(audio.destination);
      o.start();
      o.stop(audio.currentTime + (ok ? 0.08 : 0.25));
    } catch (e) { /* 沒聲音就算了 */ }
  }
  const buzz = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* 不能震就算了 */ } };

  let current = null;
  // 聲音開關（記在這台裝置）
  let soundOn = (() => { try { return localStorage.getItem('scanSound') !== 'off'; } catch (e) { return true; } })();

  // 掃描框：畫面上的位置（佔 scan-view 的比例），只認框裡的條碼（攤位上旁邊的商品不會被掃到）
  const BOX = { left: 0.08, right: 0.92, top: 0.3, bottom: 0.62 };

  function open(opts) {
    if (current) current.close();
    try { if (!audio) { const A = window.AudioContext || window.webkitAudioContext; if (A) audio = new A(); } if (audio && audio.state === 'suspended') audio.resume(); } catch (e) { /* 沒聲音就算了 */ }
    const wrap = document.createElement('div');
    wrap.className = 'scan' + (opts.over ? ' is-over' : ''); // over：從視窗（例：修改商品）裡打開的，要蓋在視窗上面
    wrap.innerHTML = `
      <div class="scan-view">
        <video playsinline muted autoplay></video>
        <div class="scan-frame" data-scan-frame><i></i><i></i><i></i><i></i><span class="scan-laser"></span></div>
        <div class="scan-msg" data-scan-msg>開相機中⋯</div>
        <div class="scan-top">
          <button type="button" class="scan-ic scan-x" data-scan-close aria-label="關掉相機">✕</button>
          <b class="scan-title">${esc(opts.title || '掃條碼')}</b>
        </div>
        <span class="scan-tools"><!-- 放右下角，單手拇指按得到 -->
          <button type="button" class="scan-ic" data-scan-torch hidden aria-label="手電筒">🔦</button>
          <button type="button" class="scan-ic" data-scan-sound aria-label="聲音">${soundOn ? '🔊' : '🔇'}</button>
        </span>
        <div class="scan-zoom" data-scan-zoom hidden><span>－</span><input type="range" aria-label="放大"><span>＋</span></div>
        <div class="scan-flash" data-scan-flash hidden></div>
      </div>
      <div class="scan-sheet">
        <div class="scan-foot" data-scan-foot></div>
        <div class="scan-bottom">
          <button type="button" class="btn scan-key" data-scan-key>⌨️ 打數字</button>
          <button type="button" class="btn btn-primary scan-done" data-scan-done>${esc(opts.doneText || '完成')}</button>
        </div>
        <form class="scan-type" data-scan-type hidden><input class="input" inputmode="numeric" autocomplete="off" placeholder="條碼下面的數字" maxlength="30"><button type="submit" class="btn btn-small">送出</button></form>
      </div>`;
    document.body.appendChild(wrap);
    document.body.classList.add('has-scan');
    const video = wrap.querySelector('video');
    const msg = wrap.querySelector('[data-scan-msg]');
    const flashEl = wrap.querySelector('[data-scan-flash]');
    const frame = wrap.querySelector('[data-scan-frame]');
    const footEl = wrap.querySelector('[data-scan-foot]');
    let handler = opts.onCode;
    let footHandler = null;
    let stream = null;
    let track = null;
    let closed = false;
    let paused = 0;
    let last = { code: '', at: 0 };
    let timer = null;
    let flashTimer = null;
    let torchOn = false;
    // 掃的時候螢幕不要自己變暗、關掉（支援的手機）；切回來再要一次
    let wake = null;
    const keepAwake = () => { try { if (navigator.wakeLock && !closed) navigator.wakeLock.request('screen').then((w) => { wake = w; }).catch(() => {}); } catch (e) { /* 不支援就算了 */ } };
    const onVis = () => { if (document.visibilityState === 'visible') keepAwake(); };
    document.addEventListener('visibilitychange', onVis);
    keepAwake();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const api = {
      close() {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        window.removeEventListener('hashchange', onHash);
        if (stream) stream.getTracks().forEach((t) => t.stop());
        if (wake) { wake.release().catch(() => {}); wake = null; }
        document.removeEventListener('visibilitychange', onVis);
        wrap.remove();
        document.body.classList.remove('has-scan');
        if (current === api) current = null;
        if (opts.onClose) opts.onClose();
      },
      pause() { paused++; },
      resume() { paused = Math.max(0, paused - 1); last.at = Date.now(); },
      setHandler(fn) { handler = fn; },
      // 下面清單裡的按鈕（−／＋、結帳⋯）：收銀頁重畫後換新的
      setFootHandler(fn) { footHandler = fn; },
      isOpen: () => !closed,
      // kind：ok（綠）、stay／bad（紅，stay 不會自己消失）、''（一般）
      flash(html, kind) {
        flashEl.innerHTML = html;
        flashEl.className = 'scan-flash' + (kind ? ' is-' + kind : '');
        flashEl.hidden = !html;
        void flashEl.offsetWidth;
        if (html) flashEl.classList.add('is-show');
        clearTimeout(flashTimer);
        if (kind !== 'stay') flashTimer = setTimeout(() => flashEl.classList.remove('is-show'), kind === 'bad' ? 4000 : 1400);
      },
      foot(html) { footEl.innerHTML = html; return footEl; },
      // 掃到的回饋：框變綠（或紅）、嗶一聲、震一下
      hit(ok) {
        if (soundOn) beep(ok);
        buzz(ok ? 40 : [60, 60, 60]);
        frame.classList.remove('is-ok', 'is-bad');
        void frame.offsetWidth;
        frame.classList.add(ok ? 'is-ok' : 'is-bad');
        setTimeout(() => frame.classList.remove('is-ok', 'is-bad'), 700);
      },
      el: wrap
    };
    current = api;
    const onHash = () => api.close();
    window.addEventListener('hashchange', onHash);
    wrap.querySelector('[data-scan-close]').addEventListener('click', () => api.close());
    wrap.querySelector('[data-scan-done]').addEventListener('click', () => api.close());
    footEl.addEventListener('click', (ev) => { if (footHandler) footHandler(ev, api); });
    const soundBtn = wrap.querySelector('[data-scan-sound]');
    soundBtn.addEventListener('click', () => {
      soundOn = !soundOn;
      soundBtn.textContent = soundOn ? '🔊' : '🔇';
      try { localStorage.setItem('scanSound', soundOn ? 'on' : 'off'); } catch (e) { /* 存不了就算了 */ }
      if (soundOn) beep(true);
    });
    const typeForm = wrap.querySelector('[data-scan-type]');
    wrap.querySelector('[data-scan-key]').addEventListener('click', () => {
      typeForm.hidden = !typeForm.hidden;
      if (!typeForm.hidden) typeForm.querySelector('input').focus();
    });

    const got = async (raw) => {
      const code = String(raw || '').trim();
      if (!code || closed || paused) return;
      const now = Date.now();
      if (code === last.code && now - last.at < SAME_GAP) { last.at = now; return; }
      last = { code, at: now };
      paused++;
      wrap.classList.add('is-busy');
      try { await handler(code, api); } catch (e) { api.flash(esc(e.message || '出錯了'), 'bad'); }
      wrap.classList.remove('is-busy');
      paused = Math.max(0, paused - 1);
      last.at = Date.now();
    };

    typeForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const inp = typeForm.querySelector('input');
      const v = inp.value.trim();
      inp.value = '';
      inp.blur();
      typeForm.hidden = true;
      last = { code: '', at: 0 };
      got(v);
    });

    // 框在影片裡的位置（影片用 object-fit: cover 放滿畫面，要換算）
    const cropOf = () => {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const r = video.getBoundingClientRect();
      if (!vw || !vh || !r.width || !r.height) return null;
      const s = Math.max(r.width / vw, r.height / vh);
      const ox = (r.width - vw * s) / 2;
      const oy = (r.height - vh * s) / 2;
      const x = Math.max(0, (r.width * BOX.left - ox) / s);
      const y = Math.max(0, (r.height * BOX.top - oy) / s);
      const w = Math.min(vw - x, (r.width * (BOX.right - BOX.left)) / s);
      const h = Math.min(vh - y, (r.height * (BOX.bottom - BOX.top)) / s);
      return w > 20 && h > 20 ? { x, y, w, h } : null;
    };

    // 手電筒、放大（手機支援才出現；多半是 Android）
    const setupTools = () => {
      try {
        const caps = track.getCapabilities ? track.getCapabilities() : {};
        if (caps.torch) {
          const tb = wrap.querySelector('[data-scan-torch]');
          tb.hidden = false;
          tb.addEventListener('click', async () => {
            torchOn = !torchOn;
            try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); tb.classList.toggle('is-on', torchOn); } catch (e) { torchOn = !torchOn; }
          });
        }
        if (caps.zoom && caps.zoom.max > caps.zoom.min) {
          const zb = wrap.querySelector('[data-scan-zoom]');
          const zi = zb.querySelector('input');
          const st = track.getSettings ? track.getSettings() : {};
          zi.min = caps.zoom.min;
          zi.max = Math.min(caps.zoom.max, caps.zoom.min * 5 || 5);
          zi.step = caps.zoom.step || 0.1;
          zi.value = st.zoom || caps.zoom.min;
          zb.hidden = false;
          zi.addEventListener('input', () => { track.applyConstraints({ advanced: [{ zoom: Number(zi.value) }] }).catch(() => {}); });
        }
      } catch (e) { /* 沒有就算了 */ }
    };

    (async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('這個瀏覽器不能開相機'), { name: 'NoCamera' });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        if (closed) { stream.getTracks().forEach((t) => t.stop()); return; }
        track = stream.getVideoTracks()[0];
        video.srcObject = stream;
        await video.play().catch(() => {});
        setupTools();
        msg.textContent = '載入掃碼程式⋯';
        const det = await getDetector();
        if (closed) return;
        msg.textContent = '把條碼放進框裡';
        wrap.classList.add('is-ready');
        const loop = async () => {
          if (closed) return;
          if (!paused && video.readyState >= 2) {
            try {
              const c = cropOf();
              let src = video;
              if (c) {
                canvas.width = Math.round(c.w);
                canvas.height = Math.round(c.h);
                ctx.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
                src = canvas;
              }
              const found = await det.detect(src);
              if (found && found.length) got(found[0].rawValue);
            } catch (e) { /* 這一張沒掃到 */ }
          }
          timer = setTimeout(loop, 100);
        };
        loop();
      } catch (e) {
        if (closed) return;
        msg.classList.add('is-bad');
        msg.textContent = e.name === 'NotAllowedError' ? '相機被拒絕了：到手機的設定允許這個網站用相機，再按一次「📷 掃條碼」。也可以按下面「⌨️ 打數字」。'
          : e.name === 'NotFoundError' ? '找不到相機。可以按下面「⌨️ 打數字」。'
          : e.name === 'NoCamera' ? '這個瀏覽器不能開相機。可以按下面「⌨️ 打數字」。'
          : '開不了相機或載入不了掃碼程式（要有網路）。可以按下面「⌨️ 打數字」。';
      }
    })();
    return api;
  }

  // 條碼比對用：英文轉大寫；UPC-A（12 碼）和 EAN-13（前面多一個 0）當成同一個
  function keysOf(code) {
    const c = String(code || '').trim().toUpperCase();
    if (!c) return [];
    if (/^\d{12}$/.test(c)) return [c, '0' + c];
    if (/^0\d{12}$/.test(c)) return [c, c.slice(1)];
    return [c];
  }

  // ---------- 🏷️ 貼紙：Code 128 ----------
  let jsbP = null;
  function loadJsBarcode() {
    if (window.JsBarcode) return Promise.resolve(window.JsBarcode);
    if (!jsbP) {
      jsbP = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = JSBARCODE;
        s.onload = () => resolve(window.JsBarcode);
        s.onerror = () => { jsbP = null; reject(new Error('載入不了條碼程式（要有網路）')); };
        document.head.appendChild(s);
      });
    }
    return jsbP;
  }
  /** items：[{ code, title, sub }]，每一個畫一張貼紙到 el */
  async function labels(el, items) {
    const JsBarcode = await loadJsBarcode();
    el.innerHTML = items.map((it, i) => `<div class="label-card"><div class="label-title">${esc(it.title)}</div><svg data-lb="${i}"></svg>${it.sub ? `<div class="label-sub">${esc(it.sub)}</div>` : ''}</div>`).join('');
    items.forEach((it, i) => {
      JsBarcode(el.querySelector(`[data-lb="${i}"]`), it.code, { format: 'CODE128', width: 2, height: 46, fontSize: 15, margin: 4, textMargin: 2 });
    });
  }

  window.BarcodeScan = { open, keysOf, labels };
})();
