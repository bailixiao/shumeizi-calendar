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
  const back = '<a class="btn back-btn" href="#/admin/shop">‹ 回團購</a>';
  const canEdit = () => { const r = Api.adminWho().role; return r === '總管理者' || r === '植素'; };
  const hashOf = (id) => '#/admin/shop/cash/' + (id ? encodeURIComponent(id) : '-');

  // 這一筆（換頁還留著，同一場才用）
  let cart = null;
  const newCart = (dutyId) => ({ dutyId, lines: [], pay: '現場', discount: '', name: '', note: '', editing: null });
  let members = null; // 成員名單（名字提示）
  let q = ''; // 找商品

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

  function thumb(photo, name) {
    return photo ? `<span class="cash-thumb"><img src="${esc(Api.fileUrl(photo))}" alt="" loading="lazy"></span>` : `<span class="cash-thumb cash-noimg" aria-hidden="true">🌿</span>`;
  }

  async function show(body, guard, param) {
    body.innerHTML = `${back}<h2>🧾 現場收銀</h2><p class="panel-empty">載入中⋯</p>`;
    const dutyId = param === undefined || param === null || param === '' ? null : param === '-' ? '' : param;
    let d;
    try { d = await Api.admin('adminShopCash', dutyId === null ? {} : { dutyId }, true); } catch (e) { guard(e, body); return; }
    if (dutyId === null) {
      if (d.suggest) { location.replace(hashOf(d.suggest)); return; }
      body.innerHTML = `
        ${back}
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
    const prod = (id) => d.products.find((p) => p.id === id);
    const priceOf = (p, option) => { if (!option) return p.price; const o = (p.options || []).find((x) => x.name === option); return o ? o.price : p.price; };
    const leftOf = (p, option) => { if (!p.options) return p.left; const o = p.options.find((x) => x.name === option); return o ? o.left : 0; };
    const inCart = (id) => cart.lines.filter((l) => l.id === id).reduce((n, l) => n + l.qty, 0);
    const sum = { n: d.sales.length, total: 0 };
    PAYS.forEach(([v]) => { sum[v] = 0; });
    d.sales.forEach((o) => { sum.total += o.total; sum[o.pay] = (sum[o.pay] || 0) + o.total; });
    const opts = d.duties.map((x) => `<option value="${esc(x.id)}"${x.id === d.where.id ? ' selected' : ''}>${esc(Fmt.shortDate(x.date))} ${esc(x.location ? x.location + ' ' : '')}${esc(x.name)}${x.date > d.today ? '（還沒到）' : ''}</option>`).join('');
    body.innerHTML = `
      ${back}
      <h2>🧾 現場收銀</h2>
      ${flash || ''}
      <label class="form-row cash-where"><span>場次</span><select class="input" data-where>${opts}<option value="-"${d.where.id ? '' : ' selected'}>其他（不是出攤，今天）</option></select></label>
      ${d.where.date > d.today ? `<p class="hint">⏳ 這場還沒到（${esc(Fmt.shortDate(d.where.date))}），賣的會記在那天。試賣完記得「取消這筆」。</p>` : ''}
      <p class="cash-sum">這場收了 <b>${sum.n}</b> 筆・<b>${money(sum.total)}</b>${sum.n ? `<small>${PAYS.filter(([v]) => sum[v]).map(([v, l]) => `${l} ${money(sum[v])}`).join('・')}</small>` : ''}</p>
      ${edit ? `
      <input class="input cash-q" type="search" data-q placeholder="🔍 找商品（名稱、編號）" value="${esc(q)}">
      <div class="cash-grid" data-grid></div>
      <section class="cash-cart" data-cart></section>
      <div class="cash-bar" data-bar></div>` : '<p class="hint">唯讀帳號只能看。</p>'}
      <h3 class="admin-sub">這場賣的</h3>
      ${d.sales.length ? `<ul class="shop-orders">${d.sales.map((o) => `<li class="shop-order${cart.editing === o.id ? ' is-editing' : ''}">
        <div class="shop-order-head"><strong>${esc(o.name)}</strong><span>${money(o.total)}</span></div>
        <p class="muted">${esc(String(o.createdAt).slice(11, 16))}・${payLabel(o.pay)}${o.note ? '・' + esc(o.note) : ''}</p>
        <p class="all-orders-items">${o.items.map((it) => `${esc(it.name)}×${it.qty}`).join('、')}${o.discounts.length ? `<small>（${o.discounts.map((x) => `${esc(x.name)} −${x.discount}`).join('、')}）</small>` : ''}</p>
        ${edit ? `<div class="admin-actions"><button type="button" class="btn btn-small" data-edit="${esc(o.id)}">✏️ 改</button><button type="button" class="btn btn-small btn-quiet-danger" data-cancel="${esc(o.id)}">取消這筆</button></div>` : ''}
      </li>`).join('')}</ul>` : '<p class="panel-empty">這場還沒有收銀。</p>'}`;

    body.querySelector('[data-where]').addEventListener('change', (ev) => { location.hash = hashOf(ev.target.value === '-' ? '' : ev.target.value); });
    const reload = async (msg) => {
      Busy.show('更新中⋯');
      try { d = await Api.admin('adminShopCash', { dutyId: d.where.id }, true); Busy.hide(); render(body, guard, d, msg); } catch (e) { Busy.hide(); guard(e, body); }
    };
    body.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
      const o = d.sales.find((x) => x.id === b.dataset.edit);
      cart = Object.assign(newCart(cart.dutyId), { editing: o.id, pay: o.pay, name: o.name === '現場客人' ? '' : o.name, note: o.note || '',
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
        reload(AdminPage.notice('success', '取消了', `${esc(o.name)} ${money(o.total)}，庫存、記帳還回去了`));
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
      drawGrid(); drawCart();
    };
    grid.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-add]');
      if (!b) return;
      const p = prod(b.dataset.add);
      if (!p.options) { add(p.id, ''); return; }
      // 有規格：選一個
      const m = Modal.open(`
        <div class="modal-form">
          <h2 class="modal-title">${esc(p.name)}</h2>
          <div class="cash-opts">${p.options.map((o) => { const n = cart.lines.filter((l) => l.id === p.id && l.option === o.name).reduce((s, l) => s + l.qty, 0); return `<button type="button" class="btn cash-opt${o.left - n <= 0 ? ' is-out' : ''}" data-opt="${esc(o.name)}"><b>${esc(o.name)}</b><small>${money(o.price)}・剩 ${o.left - n}${n ? `・這筆 ${n}` : ''}</small></button>`; }).join('')}</div>
          <div class="modal-actions"><button type="button" class="btn btn-block" data-close>返回</button></div>
        </div>`);
      m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
      m.el.querySelectorAll('[data-opt]').forEach((x) => x.addEventListener('click', () => { m.close(); add(p.id, x.dataset.opt); }));
    });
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
      bar.hidden = !c.count;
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
        drawGrid(); drawCart();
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
          const res = await Api.admin('adminShopCashSave', { dutyId: d.where.id, orderId: cart.editing || '', name: cart.name.trim(), items: cart.lines, pay: cart.pay, discount: cart.discount, note: cart.note });
          Busy.hide();
          AdminPage.clearMemo();
          cart = newCart(cart.dutyId);
          const o = res.order;
          const msg = res.warnings.length
            ? AdminPage.notice('error', `${res.updated ? '改好了' : '賣出了'}：${esc(o.name)} ${money(o.total)}（${payLabel(o.pay)}），請注意`, res.warnings.map(esc).join('；'))
            : AdminPage.notice('success', `${res.updated ? '改好了' : '賣出了'}：${esc(o.name)} ${money(o.total)}`, `${payLabel(o.pay)}・${o.items.map((it) => esc(it.name) + '×' + it.qty).join('、')}`);
          await reload(msg);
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

  window.AdminCash = { show };
})();
