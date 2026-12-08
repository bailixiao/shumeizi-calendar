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

  function open(opts) {
    if (current) current.close();
    try { if (!audio) { const A = window.AudioContext || window.webkitAudioContext; if (A) audio = new A(); } if (audio && audio.state === 'suspended') audio.resume(); } catch (e) { /* 沒聲音就算了 */ }
    const wrap = document.createElement('div');
    wrap.className = 'scan' + (opts.over ? ' is-over' : ''); // over：從視窗（例：修改商品）裡打開的，要蓋在視窗上面
    wrap.innerHTML = `
      <div class="scan-top"><b>📷 ${esc(opts.title || '掃條碼')}</b><button type="button" class="btn btn-small scan-done" data-scan-close>${esc(opts.doneText || '完成')}</button></div>
      <div class="scan-view"><video playsinline muted autoplay></video><div class="scan-frame"></div><div class="scan-msg" data-scan-msg>開相機中⋯</div></div>
      <div class="scan-flash" data-scan-flash hidden></div>
      <div class="scan-foot" data-scan-foot></div>
      <form class="scan-type" data-scan-type><input class="input" inputmode="numeric" autocomplete="off" placeholder="掃不到？打條碼數字" maxlength="30"><button type="submit" class="btn btn-small">送出</button></form>`;
    document.body.appendChild(wrap);
    document.body.classList.add('has-scan');
    const video = wrap.querySelector('video');
    const msg = wrap.querySelector('[data-scan-msg]');
    const flashEl = wrap.querySelector('[data-scan-flash]');
    let handler = opts.onCode;
    let stream = null;
    let closed = false;
    let paused = 0;
    let last = { code: '', at: 0 };
    let timer = null;
    let flashTimer = null;

    const api = {
      close() {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        window.removeEventListener('hashchange', onHash);
        if (stream) stream.getTracks().forEach((t) => t.stop());
        wrap.remove();
        document.body.classList.remove('has-scan');
        if (current === api) current = null;
        if (opts.onClose) opts.onClose();
      },
      pause() { paused++; },
      resume() { paused = Math.max(0, paused - 1); last.at = Date.now(); },
      setHandler(fn) { handler = fn; },
      isOpen: () => !closed,
      // kind：ok（綠）、bad（紅）、''（一般）
      flash(html, kind) {
        flashEl.innerHTML = html;
        flashEl.className = 'scan-flash' + (kind ? ' is-' + kind : '');
        flashEl.hidden = false;
        void flashEl.offsetWidth;
        flashEl.classList.add('is-show');
        clearTimeout(flashTimer);
        if (kind !== 'stay') flashTimer = setTimeout(() => flashEl.classList.remove('is-show'), kind === 'bad' ? 4000 : 1600);
      },
      foot(html) { wrap.querySelector('[data-scan-foot]').innerHTML = html; return wrap.querySelector('[data-scan-foot]'); },
      el: wrap
    };
    current = api;
    const onHash = () => api.close();
    window.addEventListener('hashchange', onHash);
    wrap.querySelector('[data-scan-close]').addEventListener('click', () => api.close());

    const got = async (raw) => {
      const code = String(raw || '').trim();
      if (!code || closed || paused) return;
      const now = Date.now();
      if (code === last.code && now - last.at < SAME_GAP) { last.at = now; return; }
      last = { code, at: now };
      paused++;
      try { await handler(code, api); } catch (e) { api.flash(esc(e.message || '出錯了'), 'bad'); }
      paused = Math.max(0, paused - 1);
      last.at = Date.now();
    };
    api.hit = (ok) => { beep(ok); buzz(ok ? 40 : [60, 60, 60]); };

    wrap.querySelector('[data-scan-type]').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const inp = ev.target.querySelector('input');
      const v = inp.value.trim();
      inp.value = '';
      inp.blur();
      last = { code: '', at: 0 };
      got(v);
    });

    (async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('這個瀏覽器不能開相機'), { name: 'NoCamera' });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        if (closed) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.srcObject = stream;
        await video.play().catch(() => {});
        msg.textContent = '載入掃碼程式⋯';
        const det = await getDetector();
        if (closed) return;
        msg.textContent = '對準條碼';
        const loop = async () => {
          if (closed) return;
          if (!paused && video.readyState >= 2) {
            try {
              const found = await det.detect(video);
              if (found && found.length) got(found[0].rawValue);
            } catch (e) { /* 這一張沒掃到 */ }
          }
          timer = setTimeout(loop, 120);
        };
        loop();
      } catch (e) {
        if (closed) return;
        msg.classList.add('is-bad');
        msg.textContent = e.name === 'NotAllowedError' ? '相機被拒絕了：到手機的設定允許這個網站用相機，再按一次「📷 掃條碼」。也可以在下面打條碼數字。'
          : e.name === 'NotFoundError' ? '找不到相機。可以在下面打條碼數字。'
          : e.name === 'NoCamera' ? '這個瀏覽器不能開相機。可以在下面打條碼數字。'
          : '開不了相機或載入不了掃碼程式（要有網路）。可以在下面打條碼數字。';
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
