// 管理後台：🧾 現場收銀（規格 0.6 庫存 7d，2026/12/6）。出攤時現場賣東西，一筆一筆記。
//   #/admin/shop/cash        選場次（今天有植素園出攤就直接打開那場）
//   #/admin/shop/cash/<ID>   那場的收銀（ID＝「-」：其他，不是出攤）
// 規則在伺服器（apps-script/Cash.gs）：價錢照商品庫售價、買多優惠、現場折扣；存成已付已取貨的現場訂單。
(function () {
  'use strict';

  const esc = Fmt.esc;
  const money = (n) => `${Number(n || 0).toLocaleString('zh-TW')} 元`;
  const PAYS = [['現場', '💵 付現'], ['LINE Pay', '💚 LINE Pay'], ['轉帳', '🏦 轉帳']];
  const payLabel = (p) => (PAYS.find((x) => x[0] === p) || [p, p])[1];
  const isCashier = () => Api.adminWho().role === '收銀'; // 🧾 收銀帳號（2026/12/8）：只有這一頁，沒有「回團購」
  const backHtml = () => (isCashier() ? '' : '<a class="btn back-btn" href="#/admin/shop">‹ 回團購</a>');
  const canEdit = () => { const r = Api.adminWho().role; return r === '總管理者' || r === '植素' || r === '收銀'; };
  const hashOf = (id) => '#/admin/shop/cash/' + (id ? encodeURIComponent(id) : '-');

  // 這一筆（換頁還留著，同一場才用）
  let cart = null;
  const newCart = (dutyId) => ({ dutyId, lines: [], pay: '現場', discount: '', name: '', note: '', editing: null });
  let members = null; // 成員名單（名字提示）
  let q = ''; // 找商品
  // 收銀方式（2026/12/6）：cart＝一筆一筆結帳、quick＝⚡ 只記數量（點品項按數量就記，照原價）；記在這台裝置
  let mode = (() => { try { return localStorage.getItem('cashMode') === 'quick' ? 'quick' : 'cart'; } catch (e) { return 'cart'; } })();
  let quickPay = '現場'; // 只記數量的付款方式（切一次，之後都照它）
  let scan = null; // 📷 掃條碼的相機（開著的話，收銀頁重畫後換新的處理函式）

  // ---------- 買多優惠（和 js/shop.js、apps-script/Promo.gs 同一個算法；存檔以伺服器為準） ----------
  function promoBest(prices, tiers) {
    const u = prices.map(Number).sort((a, b) => b - a);
    const n = u.length;
    const best = [0];
    for (let k = 1; k <= n; k++) {
      let b = null;
      tiers.forEach((t) => { if (t.qty <= k && best[k - t.qty] !== null) { const c = best[k - t.qty] + t.price; if (b === null || c < b) b = c; } });
      best.push(b);
    }
    const suffix = [];
    suffix[n] = 0;
    for (let i = n - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + u[i];
    let pay = suffix[0];
    for (let j = 1; j <= n; j++) if (best[j] !== null && best[j] + suffix[j] < pay) pay = best[j] + suffix[j];
    return { pay, normal: suffix[0] };
  }
  function promoApply(lines, promos) {
    const subtotal = lines.reduce((n, l) => n + l.qty * l.price, 0);
    const out = { subtotal, total: subtotal, discounts: [] };
    (promos || []).forEach((p) => {
      const prices = [];
      lines.forEach((l) => { if (p.productIds.includes(l.id)) for (let k = 0; k < l.qty; k++) prices.push(l.price); });
      if (!prices.length) return;
      const r = promoBest(prices, p.tiers);
      if (r.normal - r.pay > 0) { out.discounts.push({ name: p.name, discount: r.normal - r.pay }); out.total -= r.normal - r.pay; }
    });
    return out;
  }

  // ---------- 按了有感覺（2026/12/7）：震一下（Android；iPhone 網頁不能震）、跳 +1、下面跳出提示 ----------
  const buzz = (p) => { try { if (navigator.vibrate) navigator.vibrate(p || 12); } catch (e) { /* 不能震就算了 */ } };
  let toastTimer = 0;
  function toast(html, kind) {
    let t = document.querySelector('.cash-toast');
    if (!t) { t = document.createElement('div'); t.className = 'cash-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.className = 'cash-toast' + (kind === 'error' ? ' is-warn' : '');
    t.innerHTML = html;
    void t.offsetWidth; // 重新播動畫
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-on'), kind === 'error' ? 3200 : 1800);
  }
  function pop(el, text) {
    if (!el) return;
    el.classList.remove('is-bump');
    void el.offsetWidth;
    el.classList.add('is-bump');
    if (!text) return;
    const s = document.createElement('span');
    s.className = 'cash-float';
    s.textContent = text;
    el.appendChild(s);
    setTimeout(() => s.remove(), 700);
  }

  function thumb(photo, name) {
    return photo ? `<span class="cash-thumb"><img src="${esc(Api.fileUrl(photo))}" alt="" loading="lazy"></span>` : `<span class="cash-thumb cash-noimg" aria-hidden="true">🌿</span>`;
  }

  async function show(body, guard, param) {
    body.innerHTML = `${backHtml()}<h2>🧾 現場收銀</h2><p class="panel-empty">載入中⋯</p>`;
    const dutyId = param === undefined || param === null || param === '' ? null : param === '-' ? '' : param;
    let d;
    try { d = await Api.admin('adminShopCash', dutyId === null ? {} : { dutyId }, true); } catch (e) { guard(e, body); return; }
    if (dutyId === null) {
      if (d.suggest) { location.replace(hashOf(d.suggest)); return; }
      body.innerHTML = `
        ${backHtml()}
        <h2>🧾 現場收銀</h2>
        <p class="hint">今天沒有植素園出攤。選一場（前 30 天到之後 14 天的活動：可以補記以前的、先試賣還沒到的），或「其他」：</p>
        <ul class="shop-group-list">${d.duties.map((x) => `<li><a class="shop-group-card" href="${hashOf(x.id)}">
          <span class="shop-group-name">${esc(Fmt.shortDate(x.date))} ${esc(x.name)}</span>
          <span class="shop-group-meta">${esc(Fmt.catLabel(x.category))}${x.location ? '・' + esc(x.location) : ''}${x.date > d.today ? '・還沒到' : ''}</span></a></li>`).join('')}
          <li><a class="shop-group-card" href="${hashOf('')}"><span class="shop-group-name">其他（不是出攤）</span><span class="shop-group-meta">日期＝今天</span></a></li></ul>`;
      return;
    }
    if (!cart || cart.dutyId !== dutyId) cart = newCart(dutyId);
    if (!members && canEdit()) Api.admin('adminMembers', {}, true).then((m) => { members = (m.members || []).filter((x) => x.active !== false); }).catch(() => { members = []; });
    render(body, guard, d, '');
  }

  function render(body, guard, d, flash) {
    const edit = canEdit();
    const quickOn = () => mode === 'quick' && !cart.editing; // 改單時照一筆一筆結帳的畫面
    const prod = (id) => d.products.find((p) => p.id === id);
    const priceOf = (p, option) => { if (!option) return p.price; const o = (p.options || []).find((x) => x.name === option); return o ? o.price : p.price; };
    const leftOf = (p, option) => { if (!p.options) return p.left; const o = p.options.find((x) => x.name === option); return o ? o.left : 0; };
    const inCart = (id) => cart.lines.filter((l) => l.id === id).reduce((n, l) => n + l.qty, 0);
    const sum = { n: d.sales.length, total: 0 };
    PAYS.forEach(([v]) => { sum[v] = 0; });
    d.sales.forEach((o) => { sum.total += o.total; sum[o.pay] = (sum[o.pay] || 0) + o.total; });
    const opts = d.duties.map((x) => `<option value="${esc(x.id)}"${x.id === d.where.id ? ' selected' : ''}>${esc(Fmt.shortDate(x.date))} ${esc(x.location ? x.location + ' ' : '')}${esc(x.name)}${x.date > d.today ? '（還沒到）' : ''}</option>`).join('');
    body.innerHTML = `
      ${backHtml()}
      <h2>🧾 現場收銀</h2>
      ${flash || ''}
      <label class="form-row cash-where"><span>場次</span><select class="input" data-where>${opts}<option value="-"${d.where.id ? '' : ' selected'}>其他（不是出攤，今天）</option></select></label>
      ${d.where.date > d.today ? `<p class="hint">⏳ 這場還沒到（${esc(Fmt.shortDate(d.where.date))}），賣的會記在那天。試賣完記得「取消這筆」。</p>` : ''}
      <p class="cash-sum">這場收了 <b>${sum.n}</b> 筆・<b>${money(sum.total)}</b>${sum.n ? `<small>${PAYS.filter(([v]) => sum[v]).map(([v, l]) => `${l} ${money(sum[v])}`).join('・')}</small>` : ''}</p>
      <button type="button" class="btn btn-block cash-close-btn" data-close-day>🏁 結束營業（看這場的營業額、下載 Excel）</button>
      ${edit ? `
      <div class="seg cash-mode">${[['cart', '🛒 一筆一筆結帳'], ['quick', '⚡ 只記數量']].map(([v, l]) => `<label class="seg-item"><input type="radio" name="cashmode" value="${v}"${quickOn() === (v === 'quick') ? ' checked' : ''}${cart.editing ? ' disabled' : ''}><span>${l}</span></label>`).join('')}</div>
      ${quickOn() ? `<div class="cash-quick">
        <div class="form-row"><span>付款（之後記的都算這個）</span><div class="seg">${PAYS.map(([v, l]) => `<label class="seg-item"><input type="radio" name="quickpay" value="${v}"${quickPay === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
        <p class="hint">點商品 → 按數量，馬上記下來（照原價，不算買多優惠）。記錯了在下面「這場賣的」按「取消這筆」。</p></div>` : ''}
      <div class="cash-search"><input class="input cash-q" type="search" data-q placeholder="🔍 找商品（名稱、編號）" value="${esc(q)}"><button type="button" class="btn cash-scan-btn" data-scan>📷 掃條碼</button></div>
      <div class="cash-grid" data-grid></div>
      <section class="cash-cart" data-cart${quickOn() ? ' hidden' : ''}></section>
      <div class="cash-bar" data-bar></div>` : '<p class="hint">唯讀帳號只能看。</p>'}
      <h3 class="admin-sub">這場賣的</h3>
      ${d.sales.length ? `<ul class="shop-orders">${d.sales.map((o) => `<li class="shop-order${cart.editing === o.id ? ' is-editing' : ''}">
        <div class="shop-order-head"><strong>${o.quick ? '⚡ ' : ''}${esc(o.name)}</strong><span>${money(o.total)}</span></div>
        <p class="muted">${esc(String(o.createdAt).slice(11, 16))}・${payLabel(o.pay)}${o.note ? '・' + esc(o.note) : ''}</p>
        ${itemsTable(o)}${o.discounts.length ? `<p class="all-orders-items"><small>${o.discounts.map((x) => `${esc(x.name)} −${x.discount}`).join('、')}</small></p>` : ''}
        ${edit ? `<div class="admin-actions"><button type="button" class="btn btn-small" data-edit="${esc(o.id)}">✏️ 改</button><button type="button" class="btn btn-small btn-quiet-danger" data-cancel="${esc(o.id)}">取消這筆</button></div>` : ''}
      </li>`).join('')}</ul>` : '<p class="panel-empty">這場還沒有收銀。</p>'}`;

    body.querySelector('[data-where]').addEventListener('change', (ev) => { location.hash = hashOf(ev.target.value === '-' ? '' : ev.target.value); });
    body.querySelector('[data-close-day]').addEventListener('click', () => { closeDay(body, guard, d); window.scrollTo(0, 0); });
    const reload = async (msg) => {
      Busy.show('更新中⋯');
      try { d = await Api.admin('adminShopCash', { dutyId: d.where.id }, true); Busy.hide(); render(body, guard, d, msg); } catch (e) { Busy.hide(); guard(e, body); }
    };
    body.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
      const o = d.sales.find((x) => x.id === b.dataset.edit);
      cart = Object.assign(newCart(cart.dutyId), { editing: o.id, quick: !!o.quick, pay: o.pay, name: o.name === '現場客人' ? '' : o.name, note: o.note || '',
        discount: String((o.discounts.find((x) => x.id === 'cash') || {}).discount || ''),
        lines: o.items.filter((it) => !it.gift).map((it) => ({ id: it.id, option: it.option || '', qty: it.qty })) });
      render(body, guard, d, '');
      body.querySelector('[data-cart]').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    body.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
      const o = d.sales.find((x) => x.id === b.dataset.cancel);
      if (!(await Confirm.open({ title: '取消這筆？', rows: [['名字', o.name], ['金額', money(o.total)], ['品項', o.items.map((it) => it.name + '×' + it.qty).join('、')]], note: '庫存、記帳會還回去。', confirmText: '取消這筆', danger: true }))) return;
      Busy.show('取消中⋯');
      try {
        await Api.admin('adminShopOrderSet', { orderId: o.id, cancel: true });
        Busy.hide();
        AdminPage.clearMemo();
        if (cart.editing === o.id) cart = newCart(cart.dutyId);
        buzz();
        await reload(AdminPage.notice('success', '取消了', `${esc(o.name)} ${money(o.total)}，庫存、記帳還回去了`));
        toast(`↩️ 取消了<b>${money(o.total)}</b><small>庫存、記帳還回去了</small>`);
      } catch (e) { Busy.hide(); if (!guard(e)) alert(e.message || '取消失敗'); }
    }));
    if (!edit) return;

    // ---------- 商品格子 ----------
    const grid = body.querySelector('[data-grid]');
    const drawGrid = () => {
      const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const list = d.products.filter((p) => words.every((w) => (p.name + ' ' + p.code + ' ' + (p.options || []).map((o) => o.name).join(' ')).toLowerCase().indexOf(w) !== -1));
      grid.innerHTML = list.length ? list.map((p) => {
        const left = p.options ? p.options.reduce((n, o) => n + o.left, 0) : p.left;
        const n = inCart(p.id);
        const prices = p.options ? [...new Set(p.options.map((o) => o.price))] : [p.price];
        return `<button type="button" class="cash-item${n ? ' is-in' : ''}${left - n <= 0 ? ' is-out' : ''}" data-add="${esc(p.id)}">
          ${thumb(p.photo, p.name)}
          <span class="cash-name">${esc(p.name)}</span>
          <span class="cash-price">${prices.length > 1 ? `${Math.min(...prices)}～${Math.max(...prices)}` : prices[0]} 元${p.options ? `<small>${p.options.length} 種</small>` : ''}</span>
          <span class="cash-left">剩 ${left - n}</span>
          ${n ? `<b class="cash-badge">${n}</b>` : ''}
        </button>`;
      }).join('') : '<p class="panel-empty">找不到商品</p>';
    };
    const add = (id, option) => {
      const l = cart.lines.find((x) => x.id === id && x.option === option);
      if (l) l.qty = Math.min(l.qty + 1, 99); else cart.lines.push({ id, option, qty: 1 });
      buzz();
      drawGrid(); drawCart();
      pop(grid.querySelector(`[data-add="${CSS.escape(id)}"]`), '+1');
      pop(bar);
    };
    body.querySelectorAll('input[name=cashmode]').forEach((r) => r.addEventListener('change', () => {
      mode = r.value;
      try { localStorage.setItem('cashMode', mode); } catch (e) { /* 存不了就算了 */ }
      render(body, guard, d, '');
    }));
    body.querySelectorAll('input[name=quickpay]').forEach((r) => r.addEventListener('change', () => { quickPay = r.value; }));
    // ⚡ 只記數量：按數量就存
    const quickSave = async (p, option, n) => {
      Busy.show('記下來⋯');
      try {
        const res = await Api.admin('adminShopCashSave', { dutyId: d.where.id, items: [{ id: p.id, option, qty: n }], pay: quickPay, quick: true });
        Busy.hide();
        AdminPage.clearMemo();
        const o = res.order;
        buzz(res.warnings.length ? [30, 60, 30] : [20, 40, 20]);
        await reload(AdminPage.notice(res.warnings.length ? 'error' : 'success', `⚡ 記下了：${esc(o.items[0].name)}×${n}・${money(o.total)}（${payLabel(o.pay)}）`, res.warnings.length ? res.warnings.map(esc).join('；') : '記錯了在下面「這場賣的」按「取消這筆」。'));
        toast(`✅ 記下了<b>${esc(o.items[0].name)}×${n}</b><small>${money(o.total)}・${payLabel(o.pay)}</small>`, res.warnings.length ? 'error' : '');
      } catch (e) {
        Busy.hide();
        if (!guard(e)) alert((e.message || '沒有記下來') + (e.details ? '\n' + e.details.map((x) => x.message).join('\n') : ''));
      }
    };
    const quickQty = (p, option) => new Promise((done) => {
      const price = priceOf(p, option);
      let busy = false;
      const m = Modal.open(`
        <div class="modal-form">
          <h2 class="modal-title">${esc(p.name)}${option ? '（' + esc(option) + '）' : ''}</h2>
          <p class="modal-note">${money(price)}・剩 ${leftOf(p, option)}・${payLabel(quickPay)}</p>
          <div class="cash-nums">${Array.from({ length: 12 }, (x, i) => `<button type="button" class="btn cash-num" data-n="${i + 1}">${i + 1}</button>`).join('')}</div>
          <label class="form-row"><span>其他數量</span><input class="input" inputmode="numeric" maxlength="2" data-other></label>
          <div class="modal-actions">
            <button type="button" class="btn btn-block btn-primary" data-other-go>記下</button>
            <button type="button" class="btn btn-block" data-close>返回</button>
          </div>
        </div>`, () => { if (!busy) done(false); });
      const go = async (n) => { busy = true; m.close(); await quickSave(p, option, n); done(true); };
      m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
      m.el.querySelectorAll('[data-n]').forEach((x) => x.addEventListener('click', () => { buzz(); go(Number(x.dataset.n)); }));
      m.el.querySelector('[data-other-go]').addEventListener('click', () => {
        const n = Number(m.el.querySelector('[data-other]').value);
        if (!Number.isInteger(n) || n <= 0) { m.el.querySelector('[data-other]').focus(); return; }
        go(n);
      });
    });
    // 有規格：選一個（回傳選的規格，沒選＝null）
    const pickOption = (p) => new Promise((done) => {
      let picked = null;
      const m = Modal.open(`
        <div class="modal-form">
          <h2 class="modal-title">${esc(p.name)}</h2>
          <div class="cash-opts">${p.options.map((o) => { const n = cart.lines.filter((l) => l.id === p.id && l.option === o.name).reduce((s, l) => s + l.qty, 0); return `<button type="button" class="btn cash-opt${o.left - n <= 0 ? ' is-out' : ''}" data-opt="${esc(o.name)}"><b>${esc(o.name)}</b><small>${money(o.price)}・剩 ${o.left - n}${n ? `・這筆 ${n}` : ''}</small></button>`; }).join('')}</div>
          <div class="modal-actions"><button type="button" class="btn btn-block" data-close>返回</button></div>
        </div>`, () => done(picked));
      m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
      m.el.querySelectorAll('[data-opt]').forEach((x) => x.addEventListener('click', () => { picked = x.dataset.opt; m.close(); }));
    });
    // 選好商品（＋規格）之後：一筆一筆＝加 1 個；只記數量＝按數量
    const take = async (p, option) => {
      if (quickOn()) return quickQty(p, option);
      add(p.id, option);
      return true;
    };
    grid.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-add]');
      if (!b) return;
      const p = prod(b.dataset.add);
      if (!p.options) { take(p, ''); return; }
      const o = await pickOption(p);
      if (o !== null) take(p, o);
    });

    // ---------- 📷 掃條碼 ----------
    // 認得：原廠條碼（商品／規格的 barcode）、自己印的貼紙（編號；有規格＝編號-第幾個，只有編號就問規格）
    const codeMap = {};
    const put = (code, p, option) => { BarcodeScan.keysOf(code).forEach((k) => { if (!codeMap[k]) codeMap[k] = { p, option }; }); };
    d.products.forEach((p) => {
      if (p.options) p.options.forEach((o, i) => { if (o.barcode) put(o.barcode, p, o.name); if (p.code) put(p.code + '-' + (i + 1), p, o.name); });
      else if (p.barcode) put(p.barcode, p, '');
    });
    d.products.forEach((p) => { if (p.code) put(p.code, p, p.options ? null : ''); });
    const lookup = (code) => { for (const k of BarcodeScan.keysOf(code)) if (codeMap[k]) return codeMap[k]; return null; };
    // 相機下面的清單（像收銀 App 的購物車）：每一樣、單價、−／＋、小計；下面的大按鈕＝去結帳（幾件多少錢）
    const cartFoot = (hl) => {
      if (!scan) return null;
      const doneBtn = scan.el.querySelector('[data-scan-done]');
      if (quickOn()) {
        doneBtn.textContent = '完成';
        return scan.foot(`<p class="scan-cart muted">⚡ 掃到商品 → 按數量就記下（${esc(payLabel(quickPay))}）。</p>`);
      }
      const c = calc();
      doneBtn.innerHTML = c.count ? `🧾 去結帳・${c.count} 件・${money(c.total)}` : '完成';
      if (!c.count) return scan.foot('<p class="scan-cart muted">把條碼放進框裡，掃到一次加 1 個。</p>');
      let sum = 0;
      const lis = cart.lines.map((l, i) => {
        const p = prod(l.id);
        if (!p) return '';
        const pr = priceOf(p, l.option);
        sum += pr * l.qty;
        return `<li class="scan-li${hl === i ? ' is-new' : ''}"><span class="scan-li-name">${esc(p.name)}${l.option ? '（' + esc(l.option) + '）' : ''}<small>${money(pr)}</small></span>
          <span class="cash-step"><button type="button" class="btn btn-small" data-sl="${i}" data-sd="-1" aria-label="少一個">−</button><b>${l.qty}</b><button type="button" class="btn btn-small" data-sl="${i}" data-sd="1" aria-label="多一個">＋</button></span>
          <span class="scan-li-amt">${money(pr * l.qty)}</span></li>`;
      }).reverse().join(''); // 新加的在最上面（拇指附近看得到）
      const el = scan.foot(`<ul class="scan-lines">${lis}</ul>${sum > c.total ? `<p class="scan-cart muted">優惠、折扣 −${money(sum - c.total)}</p>` : ''}`);
      { const li = el.querySelector('.scan-li.is-new'); if (li) li.scrollIntoView({ block: 'nearest' }); }
      return el;
    };
    const footClick = (ev) => {
      const b = ev.target.closest('[data-sl]');
      if (!b) return;
      const i = Number(b.dataset.sl);
      const l = cart.lines[i];
      if (!l) return;
      l.qty = Math.min(99, l.qty + Number(b.dataset.sd));
      if (l.qty <= 0) cart.lines.splice(i, 1);
      buzz();
      drawGrid(); drawCart();
      cartFoot();
    };
    // 不認得的條碼：記給哪個商品
    const assign = (code) => new Promise((done) => {
      let saved = null;
      const rows = [];
      d.products.forEach((p) => { if (p.options) p.options.forEach((o) => rows.push({ p, option: o.name, has: o.barcode })); else rows.push({ p, option: '', has: p.barcode }); });
      const m = Modal.open(`
        <div class="modal-form">
          <h2 class="modal-title">條碼 ${esc(code)} 是哪個商品？</h2>
          <p class="modal-note">選一個，之後掃這個條碼就認得了。</p>
          <input class="input" type="search" data-aq placeholder="🔍 找商品（名稱、編號）">
          <div class="scan-assign" data-alist></div>
          <div class="form-error" data-aerr hidden></div>
          <div class="modal-actions"><button type="button" class="btn btn-block" data-close>返回</button></div>
        </div>`, () => done(saved));
      const list = m.el.querySelector('[data-alist]');
      const draw = (w) => {
        const words = w.trim().toLowerCase().split(/\s+/).filter(Boolean);
        list.innerHTML = rows.map((r, i) => ({ r, i })).filter(({ r }) => words.every((x) => (r.p.name + ' ' + r.p.code + ' ' + r.option).toLowerCase().indexOf(x) !== -1))
          .map(({ r, i }) => `<button type="button" class="btn scan-assign-item" data-ai="${i}"><b>${esc(r.p.code ? r.p.code + ' ' : '')}${esc(r.p.name)}${r.option ? '（' + esc(r.option) + '）' : ''}</b>${r.has ? `<small>已經有條碼 ${esc(r.has)}，會換成新的</small>` : ''}</button>`).join('') || '<p class="panel-empty">找不到商品</p>';
      };
      draw('');
      const aq = m.el.querySelector('[data-aq]');
      aq.addEventListener('input', (ev) => { if (!ev.isComposing) draw(aq.value); });
      aq.addEventListener('compositionend', () => draw(aq.value));
      m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
      list.addEventListener('click', async (ev) => {
        const b = ev.target.closest('[data-ai]');
        if (!b) return;
        const r = rows[Number(b.dataset.ai)];
        Busy.show('記下條碼⋯');
        try {
          const res = await Api.admin('adminShopBarcodeSet', { id: r.p.id, option: r.option, barcode: code });
          Busy.hide();
          AdminPage.clearMemo();
          if (r.option) r.p.options.find((o) => o.name === r.option).barcode = res.barcode; else r.p.barcode = res.barcode;
          put(res.barcode, r.p, r.option);
          saved = r;
          m.close();
        } catch (e) {
          Busy.hide();
          if (e.code === 'UNAUTHORIZED') { m.close(); guard(e); return; }
          const er = m.el.querySelector('[data-aerr]');
          er.textContent = e.message || '沒有記下來';
          er.hidden = false;
        }
      });
    });
    const onCode = async (code, s) => {
      let hit = lookup(code);
      if (!hit) {
        s.hit(false);
        s.flash(`❓ 查不到這個條碼<small>${esc(code)}</small>`, 'stay');
        const ask = s.foot(`<p class="scan-cart">要把 <b>${esc(code)}</b> 記給商品嗎？</p><div class="scan-ask"><button type="button" class="btn btn-primary" data-yes>🏷️ 記給商品</button><button type="button" class="btn" data-no>繼續掃</button></div>`);
        const yes = await new Promise((r) => { ask.querySelector('[data-yes]').onclick = () => r(true); ask.querySelector('[data-no]').onclick = () => r(false); });
        s.flash('', '');
        if (!yes) { cartFoot(); return; }
        const r = await assign(code);
        if (!r) { cartFoot(); return; }
        s.flash(`🏷️ 記好了<small>${esc(r.p.name)}${r.option ? '（' + esc(r.option) + '）' : ''}</small>`, 'ok');
        hit = { p: r.p, option: r.option };
      }
      let option = hit.option;
      if (option === null) { option = await pickOption(hit.p); if (option === null) return; }
      const name = hit.p.name + (option ? '（' + option + '）' : '');
      if (quickOn()) {
        s.hit(true);
        s.flash(`📦 ${esc(name)}`, '');
        await quickQty(hit.p, option);
        return;
      }
      add(hit.p.id, option);
      s.hit(true);
      s.flash(`+1 ${esc(name)}<small>${money(priceOf(hit.p, option))}</small>`, 'ok');
      { const k = cart.lines.findIndex((l) => l.id === hit.p.id && l.option === option); if (k !== -1) cart.lines.push(cart.lines.splice(k, 1)[0]); drawCart(); } // 剛掃到的移到清單最上面
      cartFoot(cart.lines.length - 1);
    };
    body.querySelector('[data-scan]').addEventListener('click', () => {
      scan = BarcodeScan.open({ title: quickOn() ? '⚡ 只記數量' : '🛒 掃到加 1 個', onCode, onClose: () => { scan = null; const c = body.querySelector('[data-cart]'); if (c && !c.hidden && cart.lines.length) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
      scan.setFootHandler(footClick);
      cartFoot();
    });
    if (scan && scan.isOpen()) { scan.setHandler(onCode); scan.setFootHandler(footClick); if (quickOn()) cartFoot(); }
    const qi = body.querySelector('[data-q]');
    qi.addEventListener('input', (ev) => { if (ev.isComposing) return; q = qi.value; drawGrid(); });
    qi.addEventListener('compositionend', () => { q = qi.value; drawGrid(); });

    // ---------- 這一筆 ----------
    const box = body.querySelector('[data-cart]');
    const bar = body.querySelector('[data-bar]');
    const calc = () => {
      const lines = cart.lines.map((l) => { const p = prod(l.id); return p ? { id: l.id, option: l.option, qty: l.qty, price: priceOf(p, l.option), name: p.name + (l.option ? `（${l.option}）` : ''), left: leftOf(p, l.option) } : null; }).filter(Boolean);
      const pr = promoApply(lines, d.promos);
      const disc = Math.max(Number(cart.discount) || 0, 0);
      return { lines, pr, disc, total: pr.total - disc, count: lines.reduce((n, l) => n + l.qty, 0) };
    };
    const drawBar = () => {
      const c = calc();
      bar.hidden = !c.count || quickOn();
      bar.innerHTML = `<span>${cart.editing ? '✏️ 改這筆・' : ''}${c.count} 件・<b>${money(c.total)}</b></span><button type="button" class="btn btn-primary btn-small" data-go-cart>結帳 ↓</button>`;
      bar.querySelector('[data-go-cart]').addEventListener('click', () => box.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    };
    const drawSums = () => {
      const c = calc();
      const s = box.querySelector('[data-sums]');
      if (s) s.innerHTML = `${c.pr.discounts.length || c.disc ? `<p class="shop-promo-row is-sub"><span>小計</span><span>${money(c.pr.subtotal)}</span></p>` : ''}
        ${c.pr.discounts.map((x) => `<p class="shop-promo-row"><span>🏷️ ${esc(x.name)}</span><b>－${money(x.discount)}</b></p>`).join('')}
        ${c.disc ? `<p class="shop-promo-row"><span>現場折扣</span><b>－${money(c.disc)}</b></p>` : ''}
        <p class="cash-total"><span>要收</span><b>${money(c.total)}</b></p>`;
      const btn = box.querySelector('[data-sell]');
      if (btn) btn.textContent = `${cart.editing ? '💾 存檔（改這筆）' : '✅ 賣出'}・${money(c.total)}`;
      drawBar();
    };
    const drawCart = () => {
      const c = calc();
      if (!c.lines.length && !cart.editing) { box.innerHTML = '<p class="hint cash-empty">點上面的商品加進這一筆。</p>'; drawBar(); return; }
      const editing = cart.editing ? d.sales.find((o) => o.id === cart.editing) : null;
      box.innerHTML = `
        <h3 class="admin-sub">${editing ? `✏️ 改：${esc(editing.name)}（${esc(String(editing.createdAt).slice(11, 16))}）` : '這一筆'}</h3>
        <ul class="cash-lines">${c.lines.map((l, i) => `<li>
          <span class="cash-line-name">${esc(l.name)}<small>${money(l.price)}${l.qty > l.left ? `・<span class="all-orders-unpaid">庫存只有 ${l.left}</span>` : ''}</small></span>
          <span class="cash-step"><button type="button" class="btn btn-small" data-minus="${i}" aria-label="少一個">−</button><b>${l.qty}</b><button type="button" class="btn btn-small" data-plus="${i}" aria-label="多一個">＋</button></span>
          <span class="cash-line-sum">${money(l.qty * l.price)}</span>
        </li>`).join('')}</ul>
        <div class="cash-sums" data-sums></div>
        <label class="form-row"><span>現場折扣（選填，整筆少收幾元）</span><input class="input" inputmode="numeric" data-k="discount" maxlength="5" value="${esc(cart.discount)}" placeholder="0"></label>
        <div class="form-row"><span>付款</span><div class="seg">${PAYS.map(([v, l]) => `<label class="seg-item"><input type="radio" name="cashpay" value="${v}"${cart.pay === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
        <label class="form-row"><span>名字（選填，沒填＝現場客人）</span><input class="input" data-k="name" maxlength="20" autocomplete="off" value="${esc(cart.name)}"></label>
        <div class="suggestions" data-sug></div>
        <label class="form-row"><span>備註（選填）</span><input class="input" data-k="note" maxlength="100" value="${esc(cart.note)}"></label>
        <div class="form-error" data-error hidden></div>
        <div class="admin-actions">
          <button type="button" class="btn btn-primary" data-sell></button>
          <button type="button" class="btn" data-clear>${editing ? '不改了' : '清空'}</button>
        </div>`;
      drawSums();
      box.querySelectorAll('[data-minus],[data-plus]').forEach((b) => b.addEventListener('click', () => {
        const l = cart.lines.filter((x) => prod(x.id))[Number(b.dataset.minus || b.dataset.plus)];
        l.qty += b.dataset.plus !== undefined ? 1 : -1;
        if (l.qty > 99) l.qty = 99;
        if (l.qty <= 0) cart.lines.splice(cart.lines.indexOf(l), 1);
        buzz();
        drawGrid(); drawCart();
        pop(bar);
      }));
      box.querySelectorAll('[data-k]').forEach((x) => x.addEventListener('input', () => {
        cart[x.dataset.k] = x.value;
        if (x.dataset.k === 'discount') drawSums();
        if (x.dataset.k === 'name') suggest();
      }));
      box.querySelectorAll('input[name=cashpay]').forEach((r) => r.addEventListener('change', () => { cart.pay = r.value; }));
      // 名字：成員名單提示（別名也找得到）
      const sug = box.querySelector('[data-sug]');
      const suggest = () => {
        const v = cart.name.trim();
        const list = v && members ? members.filter((m) => (m.name.indexOf(v) !== -1 && m.name !== v) || (m.aliases || []).some((a) => a.indexOf(v) !== -1)).slice(0, 8) : [];
        sug.innerHTML = list.map((m) => `<button type="button" class="suggestion" data-suggest="${esc(m.name)}">${esc(m.name)}${(m.aliases || []).length ? `<small>${esc(m.aliases.join('、'))}</small>` : ''}${m.temple ? `<small>${esc(m.temple)}</small>` : ''}</button>`).join('');
      };
      sug.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-suggest]');
        if (!b) return;
        cart.name = b.dataset.suggest;
        box.querySelector('[data-k=name]').value = cart.name;
        sug.innerHTML = '';
      });
      box.querySelector('[data-clear]').addEventListener('click', () => { cart = newCart(cart.dutyId); drawGrid(); drawCart(); render(body, guard, d, ''); });
      box.querySelector('[data-sell]').addEventListener('click', async () => {
        const err = box.querySelector('[data-error]');
        const now = calc();
        if (!now.lines.length) { err.textContent = '請至少選一樣商品'; err.hidden = false; return; }
        Busy.show(cart.editing ? '存檔中⋯' : '賣出中⋯');
        try {
          const res = await Api.admin('adminShopCashSave', { dutyId: d.where.id, orderId: cart.editing || '', quick: !!cart.quick, name: cart.name.trim(), items: cart.lines, pay: cart.pay, discount: cart.discount, note: cart.note });
          Busy.hide();
          AdminPage.clearMemo();
          cart = newCart(cart.dutyId);
          const o = res.order;
          const msg = saleNotice(res.warnings.length ? 'error' : 'success', `${res.updated ? '改好了' : '賣出了'}：${o.name} ${money(o.total)}`, o, res.warnings);
          buzz(res.warnings.length ? [30, 60, 30] : [20, 40, 20]);
          await reload(msg);
          toast(`${res.updated ? '💾 改好了' : '✅ 賣出了'}<b>${money(o.total)}</b><small>${payLabel(o.pay)}・${esc(o.name)}</small>`, res.warnings.length ? 'error' : '');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (e) {
          Busy.hide();
          if (e.code === 'UNAUTHORIZED') { guard(e); return; }
          err.innerHTML = `<strong>${esc(e.message)}</strong>${(e.details || []).map((x) => '<br>' + esc(x.message)).join('')}`;
          err.hidden = false;
        }
      });
    };
    drawGrid();
    drawCart();
  }

  // ---------- 🏁 結束營業（2026/12/6）：這場的日結＋下載 Excel ----------

  /** 這場賣的加起來：付款方式、每樣商品、每一筆 */
  function daySummary(d) {
    const sales = d.sales.slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)); // 早的在前
    const pays = PAYS.map(([v, l]) => { const list = sales.filter((o) => o.pay === v); return { v, l, n: list.length, total: list.reduce((s, o) => s + o.total, 0) }; });
    const byName = {};
    let off = 0;
    sales.forEach((o) => {
      o.discounts.forEach((x) => { off += Number(x.discount) || 0; });
      o.items.filter((it) => !it.gift).forEach((it) => {
        const k = it.name;
        if (!byName[k]) byName[k] = { name: k, qty: 0, amount: 0, prices: [] };
        byName[k].qty += it.qty;
        if (byName[k].prices.indexOf(Number(it.price)) === -1) byName[k].prices.push(Number(it.price));
        byName[k].amount += it.qty * it.price - (Number(it.discount) || 0);
      });
    });
    Object.values(byName).forEach((x) => { x.prices.sort((a, b) => a - b); x.price = x.prices.length > 1 ? `${x.prices[0]}～${x.prices[x.prices.length - 1]}` : String(x.prices[0]); }); // 單價（改過價錢的寫範圍）
    const items = Object.values(byName).sort((a, b) => b.amount - a.amount || b.qty - a.qty);
    return { sales, pays, items, off, total: sales.reduce((s, o) => s + o.total, 0), qty: items.reduce((s, x) => s + x.qty, 0) };
  }

  function closeDay(body, guard, d) {
    const s = daySummary(d);
    const time = (o) => String(o.createdAt).slice(11, 16);
    const itemsOf = (o) => o.items.map((it) => `${it.name} ${it.gift ? '贈送' : it.price + '元'}×${it.qty}`).join('、');
    const lineAmt = (it) => (it.gift ? 0 : it.qty * (Number(it.price) || 0) - (Number(it.discount) || 0));
    body.innerHTML = `
      <button type="button" class="btn back-btn" data-back>‹ 回收銀</button>
      <h2>🏁 結束營業</h2>
      <dl class="detail-info">
        <div><dt>日期</dt><dd>${esc(Fmt.rocDate(d.where.date))}</dd></div>
        <div><dt>場次</dt><dd>${esc(d.where.label)}</dd></div>
      </dl>
      <div class="cash-day">
        <p class="cash-day-total"><span>營業額</span><b>${money(s.total)}</b></p>
        <p class="muted">共 ${s.sales.length} 筆・${s.qty} 件${s.off ? `・優惠和折扣少收 ${money(s.off)}` : ''}</p>
        <table class="stock-table cash-day-pay"><tbody>${s.pays.map((p) => `<tr><th>${p.l}</th><td>${p.n} 筆</td><td>${money(p.total)}</td></tr>`).join('')}</tbody></table>
        <p class="hint">付現＝錢箱裡應該多出來的現金（不含找零金）。LINE Pay、轉帳請對一下有沒有收到。</p>
      </div>
      <h3 class="admin-sub">每樣商品</h3>
      ${s.items.length ? `<div class="stock-table-wrap"><table class="stock-table cash-day-items">
        <thead><tr><th>商品</th><th>單價</th><th>數量</th><th>金額</th></tr></thead>
        <tbody>${s.items.map((x) => `<tr><td class="name">${esc(x.name)}</td><td>${esc(x.price)} 元</td><td>${x.qty}</td><td>${money(x.amount)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th>合計</th><td></td><td>${s.qty}</td><td>${money(s.total)}</td></tr></tfoot>
      </table></div>` : '<p class="panel-empty">這場還沒有收銀。</p>'}
      <h3 class="admin-sub">每一筆</h3>
      ${s.sales.length ? `<div class="stock-table-wrap"><table class="stock-table cash-day-sales">
        <thead><tr><th>時間</th><th>名字</th><th>品項</th><th>付款</th><th>金額</th></tr></thead>
        <tbody>${s.sales.map((o) => `<tr><td>${esc(time(o))}</td><td>${esc(o.name)}</td><td class="name">${o.items.map((it) => `<div class="cash-day-line"><span>${esc(it.name)}</span><small>${it.gift ? '贈送' : money(it.price)} ×${it.qty} ＝ ${money(lineAmt(it))}</small></div>`).join('')}</td><td>${payLabel(o.pay)}</td><td>${money(o.total)}</td></tr>`).join('')}</tbody>
      </table></div>` : ''}
      <div class="admin-actions">
        <button type="button" class="btn btn-primary" data-csv>⬇️ 下載 Excel</button>
        ${d.where.id && !isCashier() ? `<a class="btn" href="#/admin/shop/stall/${encodeURIComponent(d.where.id)}">📋 出攤銷售統計（盤點）</a>` : ''}
      </div>
      <p class="hint">只是看和下載，不會鎖住；回收銀還可以繼續賣、改。Excel 檔是 CSV 格式，用 Excel 直接打得開。</p>`;
    body.querySelector('[data-back]').addEventListener('click', () => { render(body, guard, d, ''); window.scrollTo(0, 0); });
    body.querySelector('[data-csv]').addEventListener('click', () => {
      const rows = [
        ['【植素園】現場收銀日結'], ['日期', d.where.date], ['場次', d.where.label], [],
        ['營業額', s.total], ['筆數', s.sales.length], ['件數', s.qty], ['優惠和折扣少收', s.off], [],
        ['付款方式', '筆數', '金額'], ...s.pays.map((p) => [p.l.replace(/^\S+\s/, ''), p.n, p.total]), [],
        ['商品', '單價', '數量', '金額'], ...s.items.map((x) => [x.name, x.price, x.qty, x.amount]), ['合計', '', s.qty, s.total], [],
        ['時間', '名字', '品項', '付款', '金額', '優惠折扣', '備註'],
        ...s.sales.map((o) => [time(o), o.name, itemsOf(o), payLabel(o.pay).replace(/^\S+\s/, ''), o.total, o.discounts.map((x) => `${x.name} -${x.discount}`).join('、'), o.note || '']), [],
        ['每一筆明細'], ['時間', '名字', '品項', '單價', '數量', '小計（扣優惠）', '付款'],
        ...[].concat(...s.sales.map((o) => o.items.map((it) => [time(o), o.name, it.name, it.gift ? 0 : it.price, it.qty, lineAmt(it), payLabel(o.pay).replace(/^\S+\s/, '')])))
      ];
      AdminStock.downloadCsv(`現場收銀日結_${d.where.date}.csv`, rows);
    });
  }

  // 賣出了／改好了的提示：每一樣的單價、數量、小計（2026/12/8，使用者要看每個品項的價錢，不要只有總價）
  // 每一樣：品名、單價、數量、小計（有優惠的寫原價）；這場賣的列表也用（2026/12/8）
  function itemsTable(o, foot) {
    const rows = o.items.map((it) => {
      const sub = it.qty * (Number(it.price) || 0);
      const dis = Number(it.discount) || 0;
      return `<tr><td>${esc(it.name)}</td><td class="num">${it.gift ? '贈送' : money(it.price)}</td><td class="num">×${it.qty}</td><td class="num">${it.gift ? '0 元' : money(sub - dis)}${dis ? `<small>（原 ${money(sub)}）</small>` : ''}</td></tr>`;
    }).join('');
    return `<table class="cash-notice-items"><tbody>${rows}</tbody>${foot ? `<tfoot><tr><th colspan="3">合計</th><th class="num">${money(o.total)}</th></tr></tfoot>` : ''}</table>`;
  }

  function saleNotice(kind, title, o, warnings) {
    const disc = (o.discounts || []).map((x) => `${esc(x.name)} −${x.discount}`).join('、');
    return `<div class="notice notice-${kind}" role="status"><p><strong>${esc(title)}</strong></p>
      <p>${esc(payLabel(o.pay))}${disc ? '・' + disc : ''}</p>
      ${itemsTable(o, true)}
      ${warnings && warnings.length ? `<p>⚠️ ${warnings.map(esc).join('；')}</p>` : ''}</div>`;
  }

  // ---------- 🏷️ 印條碼貼紙（2026/12/8）：#/admin/shop/labels ----------
  // 貼紙的條碼＝編號（有規格＝編號-第幾個規格）；收銀掃得到。
  const labelQty = {}; // 'id|規格' → 張數（換頁還留著）
  async function labels(body, guard) {
    const top = '<a class="btn back-btn" href="#/admin/shop">‹ 回團購</a><h2>🏷️ 印條碼貼紙</h2>';
    body.innerHTML = top + '<p class="panel-empty">載入中⋯</p>';
    let d;
    try { d = await Api.admin('adminShopCash', { dutyId: '' }, true); } catch (e) { guard(e, body); return; }
    const rows = [];
    d.products.forEach((p) => {
      if (!p.code) return;
      if (p.options) p.options.forEach((o, i) => rows.push({ key: p.id + '|' + o.name, code: p.code + '-' + (i + 1), title: p.name + '（' + o.name + '）', price: o.price, factory: o.barcode }));
      else rows.push({ key: p.id + '|', code: p.code, title: p.name, price: p.price, factory: p.barcode });
    });
    let lq = '';
    body.innerHTML = `${top}
      <p class="hint">沒有條碼的商品（自己做的、分裝的），印貼紙貼上去，收銀時「📷 掃條碼」就掃得到。貼紙上的條碼＝編號（有規格的＝編號-第幾個，例：A001-2；規格順序改了要重印）。已經有原廠條碼的不用印。</p>
      <div class="admin-actions no-print"><button type="button" class="btn btn-small" data-all1>沒有原廠條碼的各 1 張</button><button type="button" class="btn btn-small" data-all0>全部清成 0</button></div>
      <input class="input cash-q no-print" type="search" data-lq placeholder="🔍 找商品（名稱、編號）">
      <ul class="label-list no-print" data-llist></ul>
      <div class="cash-bar no-print"><span data-lsum></span><button type="button" class="btn btn-primary" data-print>🖨️ 印出來</button></div>
      <p class="hint no-print">按「印出來」會打開列印；手機可以選「存成 PDF」再拿去印。一般 A4 紙一頁 24 張（3 欄），剪下來用膠帶貼，或用 A4 貼紙。</p>
      <div class="label-sheet" data-sheet></div>`;
    const list = body.querySelector('[data-llist]');
    const total = () => rows.reduce((n, r) => n + (labelQty[r.key] || 0), 0);
    const drawSum = () => { body.querySelector('[data-lsum]').innerHTML = `共 <b>${total()}</b> 張`; };
    const draw = () => {
      const words = lq.trim().toLowerCase().split(/s+/).filter(Boolean);
      list.innerHTML = rows.map((r, i) => ({ r, i })).filter(({ r }) => words.every((w) => (r.title + ' ' + r.code).toLowerCase().indexOf(w) !== -1)).map(({ r, i }) => `<li class="label-row">
        <span><b>${esc(r.title)}</b><small>貼紙 ${esc(r.code)}・${money(r.price)}${r.factory ? '・有原廠條碼' : ''}</small></span>
        <span class="cash-step"><button type="button" class="btn btn-small" data-l="${i}" data-d="-1" aria-label="少一張">−</button><b>${labelQty[r.key] || 0}</b><button type="button" class="btn btn-small" data-l="${i}" data-d="1" aria-label="多一張">＋</button></span>
      </li>`).join('') || '<p class="panel-empty">找不到商品（沒有編號的不能印）</p>';
      drawSum();
    };
    draw();
    list.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-l]');
      if (!b) return;
      const r = rows[Number(b.dataset.l)];
      labelQty[r.key] = Math.max(0, Math.min(99, (labelQty[r.key] || 0) + Number(b.dataset.d)));
      b.parentNode.querySelector('b').textContent = labelQty[r.key];
      drawSum();
    });
    const lqi = body.querySelector('[data-lq]');
    lqi.addEventListener('input', (ev) => { if (ev.isComposing) return; lq = lqi.value; draw(); });
    lqi.addEventListener('compositionend', () => { lq = lqi.value; draw(); });
    body.querySelector('[data-all1]').addEventListener('click', () => { rows.forEach((r) => { if (!r.factory) labelQty[r.key] = Math.max(1, labelQty[r.key] || 0); }); draw(); });
    body.querySelector('[data-all0]').addEventListener('click', () => { rows.forEach((r) => { labelQty[r.key] = 0; }); draw(); });
    body.querySelector('[data-print]').addEventListener('click', async () => {
      const items = [];
      rows.forEach((r) => { for (let k = 0; k < (labelQty[r.key] || 0); k++) items.push({ code: r.code, title: r.title, sub: money(r.price) }); });
      if (!items.length) { alert('先按 ＋ 選要印幾張'); return; }
      Busy.show('做貼紙中⋯');
      try {
        await BarcodeScan.labels(body.querySelector('[data-sheet]'), items);
        Busy.hide();
        document.body.classList.add('print-labels');
        const done = () => { document.body.classList.remove('print-labels'); window.removeEventListener('afterprint', done); };
        window.addEventListener('afterprint', done);
        setTimeout(() => window.print(), 50);
      } catch (e) { Busy.hide(); alert(e.message || '做不出貼紙'); }
    });
  }

  window.AdminCash = { show, labels };
})();
