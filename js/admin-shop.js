// 管理後台：🛒 團購（#/admin/shop…，規格 0.6）。總管理者、植素（植素園工作坊）帳號可以改，唯讀只能看。
//   #/admin/shop            團購列表＋商品庫
//   #/admin/shop/new        開團（?from=ID：另存成新團購）
//   #/admin/shop/edit/ID    修改團購
//   #/admin/shop/g/ID       一次團購：總覽、📦 備貨清單、✅ 取貨名單（打勾訂單已確認、已取貨、已付款）、幫人下單
// 規則都在伺服器（apps-script/Shop.gs），這裡只是畫面。
(function () {
  'use strict';

  const esc = Fmt.esc;
  const state = { tab: 'stock', pickup: '', q: '' }; // 列表的分頁（stock／groups／records）、取貨名單選的場次、搜尋

  function canEdit() {
    const r = Api.adminWho().role;
    return r === '總管理者' || r === '植素';
  }

  const money = (n) => `${Number(n || 0).toLocaleString('zh-TW')} 元`;
  const itemsText = (items) => items.map((it) => `${it.gift ? '🎁' : ''}${it.name}×${it.qty}`).join('、'); // 🎁＝優惠碼送的
  // 開團表單的一場取貨（2026/11/25，像自取地點一樣可以加、刪）：行事曆的活動（data-duty）或自己填日期、時間、地點
  const pickRow = (p) => p.custom === false ? `<div class="shop-spot shop-pickrow" data-pick data-duty="${esc(p.id)}" data-label="${esc(Fmt.shortDate(p.date) + (p.startTime ? ' ' + p.startTime : '') + ' ' + p.name)}">
    <p class="shop-pick-text"><span class="cat-tag cat-${esc(p.category)}">${esc(Fmt.catLabel(p.category))}</span><b>${esc(Fmt.shortDate(p.date))}${p.startTime ? ' ' + esc(p.startTime) : ''}</b> ${esc(p.name)}${p.location ? `<small>📍 ${esc(p.location)}</small>` : ''}<small>📅 行事曆的活動（日期、地點跟著活動）</small></p>
    <button type="button" class="btn btn-small btn-quiet-danger" data-del-pick>刪除這場</button>
  </div>` : `<div class="shop-spot shop-pickrow" data-pick data-pid="${esc(p.id || '')}">
    <div class="shop-two"><label><span>日期</span><input class="input" type="date" data-k="pickDate" value="${esc(p.date || '')}"></label>
    <label><span>時間（選填）</span><input class="input" type="time" data-k="pickTime" value="${esc(p.startTime || '')}"></label></div>
    <label><span>地點</span><input class="input" data-k="pickLoc" maxlength="40" value="${esc(p.location || '')}" placeholder="例：宏宗聖堂道學院"></label>
    <button type="button" class="btn btn-small btn-quiet-danger" data-del-pick>刪除這場</button>
  </div>`;
  const newPickId = () => 'P-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); // 還沒存的自己加場次先給 id，刪場次移訂單可以選它（2026/11/30）
  // 開團表單的一個自取地點（名稱、地址、時間說明、自取日期）
  const spotDateInput = (d) => `<span class="shop-spot-date"><input class="input" type="date" data-k="spotDate" value="${esc(d)}"><button type="button" class="link-btn" data-del-date aria-label="拿掉這天">✕</button></span>`;
  const spotRow = (sp) => `<div class="shop-spot" data-spot>
    <div class="shop-two"><label><span>名稱</span><input class="input" data-k="spotName" maxlength="20" value="${esc(sp.name)}" placeholder="例：竹北"></label>
    <label><span>時間說明</span><input class="input" data-k="spotNote" maxlength="40" value="${esc(sp.note)}" placeholder="例：晚上六點後"></label></div>
    <label><span>地址</span><input class="input" data-k="spotAddress" maxlength="100" value="${esc(sp.address)}"></label>
    <div><span class="shop-spot-label">自取日期（選填；有填大家要選其中一天，沒填＝不用選日期）</span>
      <div class="shop-spot-dates" data-dates>${(sp.dates || []).map(spotDateInput).join('')}</div>
      <button type="button" class="btn btn-small" data-add-date>＋ 加一天</button></div>
    <button type="button" class="btn btn-small btn-quiet-danger" data-del-spot>刪除這個地點</button>
  </div>`;
  const pickupText = (p) => p ? `${Fmt.shortDate(p.date)}${p.startTime ? ' ' + p.startTime : ''}　${p.location || p.name}` : '（場次已拿掉）';

  function show(body, guard, sub) {
    const gm = String(sub || '').match(/^shop\/stock\/gift\/([^/?]+)/); // 💝 關心道親：這次團購的商品，出貨方式＝贈送（2026/11/4）
    if (gm) return showStockForm(body, guard, 'out', decodeURIComponent(gm[1]));
    const sm = String(sub || '').match(/^shop\/stock\/(in|out)/);
    if (sm) return showStockForm(body, guard, sm[1]);
    // 報表、出攤銷售統計表、匯入 Excel（js/admin-stock.js）
    if (/^shop\/report/.test(sub)) return AdminStock.report(body, guard);
    const cash = String(sub || '').match(/^shop\/cash(?:\/([^?]+))?/); // 🧾 現場收銀（2026/12/6，js/admin-cash.js）
    if (cash) return AdminCash.show(body, guard, cash[1] ? decodeURIComponent(cash[1]) : '');
    if (/^shop\/labels/.test(sub)) return AdminCash.labels(body, guard); // 🏷️ 印條碼貼紙（2026/12/8）
    const stall = String(sub || '').match(/^shop\/stall(?:\/([^?]+))?/);
    if (stall) return AdminStock.stall(body, guard, stall[1] ? decodeURIComponent(stall[1]) : '');
    if (/^shop\/import/.test(sub)) return AdminStock.importPage(body, guard);
    if (/^shop\/realign/.test(sub)) return AdminStock.realign(body, guard, sub.split('/')[2]);
    if (/^shop\/ledger/.test(sub)) return showLedger(body, guard);
    if (/^shop\/members/.test(sub)) return showMembers(body, guard);
    if (/^shop\/promos/.test(sub)) return AdminStock.promos(body, guard);
    if (/^shop\/coupons/.test(sub)) return AdminStock.coupons(body, guard);
    if (/^shop\/count/.test(sub)) return AdminStock.count(body, guard);
    if (/^shop\/year/.test(sub)) return AdminStock.yearClose(body, guard);
    const m = String(sub || '').match(/^shop\/(new|edit\/([^?]+)|g\/([^?]+))(?:\?from=(.+))?/);
    if (m && m[1] === 'new') return showForm(body, guard, '', m[4] ? decodeURIComponent(m[4]) : '');
    if (m && m[2]) return showForm(body, guard, decodeURIComponent(m[2]), '');
    if (m && m[3]) return showGroup(body, guard, decodeURIComponent(m[3]));
    return showList(body, guard);
  }

  // ---------- 📊 全部訂單（2026/11/30）：每個月、全部加起來，下面是訂單 ----------

  async function loadAllOrders(box, guard) {
    let d;
    try { d = await Api.admin('adminShopAllOrders', {}, true); } catch (e) { if (!guard(e, box)) box.innerHTML = `<p class="panel-empty">${esc(e.message || '載入失敗')}</p>`; return; }
    if (!box.isConnected) return;
    renderAllOrders(box, d.orders);
  }

  function renderAllOrders(box, orders) {
    const month = (o) => String(o.createdAt).slice(0, 7);
    const num = (n) => Number(n || 0).toLocaleString('zh-TW');
    const sum = (list) => ({ n: list.length, total: list.reduce((a, o) => a + o.total, 0), paid: list.reduce((a, o) => a + (o.paid ? o.total : 0), 0) });
    const months = [...new Set(orders.map(month))].filter(Boolean).sort().reverse();
    if (state.ordMonth && months.indexOf(state.ordMonth) === -1) state.ordMonth = '';
    const row = (key, label, s) => `<tr class="${state.ordMonth === key ? 'is-on' : ''}${key ? '' : ' all-orders-total'}" data-ord-month="${esc(key)}" tabindex="0">
      <th>${label}</th><td>${s.n}</td><td>${num(s.total)}</td><td>${num(s.paid)}</td><td${s.total - s.paid ? ' class="all-orders-unpaid"' : ''}>${num(s.total - s.paid)}</td></tr>`;
    const filtered = () => { const q = (state.ordQ || '').trim(); return orders.filter((o) => (!state.ordMonth || month(o) === state.ordMonth) && (!q || o.name.indexOf(q) !== -1 || o.groupName.indexOf(q) !== -1)); };
    const where = (o) => o.cash ? `🧾 現場收銀${o.pickupDate ? '：' + esc(Fmt.shortDate(o.pickupDate)) : ''}` : o.method === '自取' ? `🏠 自取：${esc(o.spot)}${o.spotDate ? ' ' + esc(Fmt.shortDate(o.spotDate)) : ''}` : o.method === '配送' ? '🚚 配送' : `🌿 出攤${o.pickupDate ? '：' + esc(Fmt.shortDate(o.pickupDate)) : ''}`;
    box.innerHTML = orders.length ? `
      <div class="stock-table-wrap"><table class="stock-table all-orders-months">
        <thead><tr><th>月份</th><th>張</th><th>金額</th><th>已付</th><th>未付</th></tr></thead>
        <tbody>${row('', '全部加起來', sum(orders))}${months.map((m) => row(m, `${m.slice(0, 4)}/${Number(m.slice(5))} 月`, sum(orders.filter((o) => month(o) === m)))).join('')}</tbody>
      </table></div>
      <p class="hint">金額單位：元。照下單日期分月份，不含取消的訂單。點月份＝下面只列那個月。</p>
      <h3 class="admin-sub">${state.ordMonth ? `${Number(state.ordMonth.slice(5))} 月的訂單` : '全部訂單'}<span class="h2-sub" data-ord-sum></span></h3>
      <input class="input" type="search" data-ord-q placeholder="🔍 找名字或團購" value="${esc(state.ordQ || '')}">
      <div data-ord-list></div>` : '<p class="panel-empty">還沒有訂單</p>';
    const drawList = () => { // 只畫清單和張數，輸入框不動
      const list = filtered();
      const sumEl = box.querySelector('[data-ord-sum]');
      if (!sumEl) return;
      sumEl.textContent = `${list.length} 張・${money(sum(list).total)}`;
      box.querySelector('[data-ord-list]').innerHTML = list.length ? `<ul class="shop-orders">${list.map((o) => `<li class="shop-order${o.picked ? ' is-picked' : ''}">
        <div class="shop-order-head"><strong>${o.web ? '🌐 ' : ''}${esc(o.name)}</strong><span>${money(o.total)}</span></div>
        <p class="muted">${o.cash ? `<a href="#/admin/shop/cash/${o.dutyId ? encodeURIComponent(o.dutyId) : '-'}">🧾 現場收銀</a>` : `<a href="#/admin/shop/g/${encodeURIComponent(o.groupId)}">🛒 ${esc(o.groupName)}</a>`}・${esc(Fmt.shortDate(o.createdAt.slice(0, 10)))} ${o.cash ? '賣出' : '下單'}</p>
        <p class="all-orders-items">${o.items.map((it) => `${it.gift ? '🎁' : ''}${esc(it.name)}×${it.qty}`).join('、')}</p>
        <p class="shop-order-where">${where(o)}・${o.pay === '轉帳' ? '轉帳' : o.pay === 'LINE Pay' ? '💚 LINE Pay' : '付現'}・${o.paid ? '<b class="all-orders-paid">已付</b>' : '<b class="all-orders-unpaid">未付</b>'}${o.picked ? '・已取貨' : ''}</p>
      </li>`).join('')}</ul>` : '<p class="panel-empty">找不到訂單</p>';
    };
    drawList();
    box.querySelectorAll('[data-ord-month]').forEach((tr) => {
      const go = () => { state.ordMonth = tr.dataset.ordMonth; renderAllOrders(box, orders); };
      tr.addEventListener('click', go);
      tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
    });
    const qi = box.querySelector('[data-ord-q]');
    // 找名字：只重畫下面的清單，輸入框不動（中文輸入法才不會被打斷）
    if (qi) qi.addEventListener('input', (ev) => { if (ev.isComposing) return; state.ordQ = qi.value; drawList(); });
    if (qi) qi.addEventListener('compositionend', () => { state.ordQ = qi.value; drawList(); });
  }

  // ---------- 列表：團購＋商品庫 ----------

  function showList(body, guard) {
    // 團購列表＋庫存（商品、目前庫存、進出紀錄）
    AdminPage.swr('shop', () => Promise.all([Api.admin('adminShop', {}, true), Api.admin('adminShopStock', {}, true)]).then(([a, s]) => Object.assign(a, { stock: s })), (data, stale) => renderList(body, guard, data, stale), body);
  }

  function renderList(body, guard, data, stale) {
    const edit = canEdit();
    const st = data.stock;
    const groupsHtml = data.groups.length ? `<ul class="shop-group-list">${data.groups.map((g) => `
      <li><a class="shop-group-card" href="#/admin/shop/g/${encodeURIComponent(g.id)}">
        <span class="shop-group-name">${esc(g.name)}</span>
        <span class="badge ${g.status === '結束' ? 'badge-full' : g.closed ? 'badge-notice' : 'badge-ok'}">${g.status === '結束' ? '已結束' : g.closed ? '已截止' : '開放中'}</span>
        <span class="shop-group-meta">${g.link ? `截止 ${esc(g.deadline)}・🛒 在賣貨便下單` : `截止 ${esc(g.deadline)}・${g.orders} 張訂單・${money(g.total)}${g.pickups.length ? '<br>取貨：' + g.pickups.map((p) => esc(Fmt.shortDate(p.date))).join('、') : ''}`}</span>
      </a></li>`).join('')}</ul>` : '<p class="panel-empty">還沒有團購。先用「➕ 商品增加」加商品，再按「＋ 開團」。</p>';
    // 📦 庫存：編號、照片、成本、售價、目前庫存（點了修改商品）
    const stockHtml = st.products.length ? `<ul class="stock-list">${st.products.map((p) => `
      <li class="stock-row${p.active ? '' : ' is-inactive'}">
        ${thumb(p.photo, p.name)}
        <button type="button" class="stock-main" data-product="${esc(p.id)}"${edit ? '' : ' disabled'}>
          <span class="stock-code">${esc(p.code || '—')}${p.category ? `<span class="stock-cat">${esc(p.category)}</span>` : ''}</span>
          <strong>${esc(p.name)}</strong>
          <small>${p.options ? `${esc(p.options.label)} ${p.options.options.length} 種` : `成本 ${p.cost !== null && p.cost !== undefined ? money(p.cost) : '—'}・售價 ${money(p.price)}`}${p.active ? '' : '・已停用'}</small>
          ${p.variants ? `<span class="stock-variants">${p.variants.map((x) => `<span class="stock-variant${x.stock - (x.reserved || 0) <= 0 ? ' is-low' : ''}">${esc(x.option || '未分規格')} <b>${x.stock}</b>${x.reserved ? `<i>預留 ${x.reserved}・可賣 ${x.stock - x.reserved}</i>` : ''}</span>`).join('')}</span>` : p.reserved ? `<span class="stock-variants"><span class="stock-variant${p.stock - p.reserved <= 0 ? ' is-low' : ''}">訂單預留 <b>${p.reserved}</b><i>可賣 ${p.stock - p.reserved}</i></span></span>` : ''}
        </button>
        <span class="stock-qty${p.stock <= 0 ? ' is-low' : ''}"><b>${p.stock}</b><small>${esc(p.unit || '份')}</small></span>
      </li>`).join('')}</ul>` : '<p class="panel-empty">還沒有商品，按上面「➕ 商品增加」，在商品選單選「🆕 新商品」。</p>';
    // 📜 進出紀錄
    const recHtml = st.records.length ? `<ul class="stock-recs">${st.records.map((r) => `
      <li class="stock-rec" data-rec-s="${esc([r.code, r.name, r.method, r.note, r.date].join(' ').toLowerCase())}" data-rec-n="${r.type === '進' ? r.qty : -r.qty}">
        <span class="stock-rec-type ${r.type === '進' ? 'is-in' : 'is-out'}">${r.type === '進' ? '進' : '出'}</span>
        <div class="stock-rec-main">
          <p><strong>${esc(r.code ? r.code + ' ' : '')}${esc(r.name)}</strong><span class="stock-rec-qty ${r.type === '進' ? 'is-in' : 'is-out'}">${r.type === '進' ? '+' : '−'}${r.qty}</span></p>
          <p class="muted">${esc(r.date)}・${esc(r.method)}・金額 ${money(r.amount)}${r.type === '出' && r.method === '售出' ? (r.price !== null ? '（售價 ' + money(r.price) + '）' : '') : (r.cost !== null ? '（成本 ' + money(r.cost) + '）' : '')}${r.by ? '・' + esc(r.by) : ''}</p>
          ${r.note ? `<p class="stock-rec-note">${esc(r.note)}</p>` : ''}
        </div>
        ${edit && !r.orderId ? `<span class="stock-rec-acts"><button type="button" class="btn btn-small" data-rec-edit="${esc(r.id)}">修改</button><button type="button" class="btn btn-small btn-quiet-danger" data-rec-del="${esc(r.id)}">刪除</button></span>` : ''}
      </li>`).join('')}</ul>` : '<p class="panel-empty">還沒有進出紀錄。</p>';
    body.innerHTML = `
      ${AdminPage.staleNote(stale)}
      ${flash}
      ${edit ? `<div class="stock-actions">
        <a class="btn stock-btn is-in" href="#/admin/shop/stock/in">➕ 商品增加</a>
        <a class="btn stock-btn is-out" href="#/admin/shop/stock/out">➖ 商品減少</a>
        <a class="btn stock-btn is-cash" href="#/admin/shop/cash">🧾 現場收銀</a>
        <a class="btn stock-btn is-label" href="#/admin/shop/labels">🏷️ 印條碼貼紙</a>
      </div>` : ''}
      <div class="seg shop-tabs">${[['stock', '📦 庫存'], ['groups', '🛒 團購'], ['records', '📜 進出紀錄'], ['orders', '📊 全部訂單']].map(([v, l]) => `<label class="seg-item"><input type="radio" name="shoptab" value="${v}"${state.tab === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>
      ${state.tab === 'orders' ? '<div data-all-orders><p class="panel-empty">載入中⋯</p></div>' : state.tab === 'groups' ? `
        <div class="admin-actions">${edit ? '<a class="btn btn-primary" href="#/admin/shop/new">＋ 開團</a>' : ''}<a class="btn" href="#/admin/shop/members">👥 會員</a></div>
        ${groupsHtml}` : state.tab === 'records' ? `
        ${edit && st.records.some((r) => r.type === '進' && r.method === '初存' && !r.orderId) ? '<div class="admin-actions"><button type="button" class="btn" data-to-buy>🔁 初存改成買進</button></div>' : ''}
        ${st.records.length ? `<div class="rec-search"><input class="input" type="search" data-rec-q placeholder="🔍 找品項（名稱、編號、口味、備註）" value="${esc(state.recQ || '')}"><p class="hint" data-rec-sum hidden></p></div>` : ''}
        ${recHtml}
        <p class="panel-empty" data-rec-none hidden>找不到符合的紀錄</p>
        <p class="hint">團購一下單就自動記「售出」，改單跟著改、取消訂單會還回去；手動記的記錯了可以「修改」或刪除。</p>` : `
        ${stockHtml}
        <div class="stock-tools">
          <a class="btn stock-tool" href="#/admin/shop/report"><span class="stock-tool-icon" aria-hidden="true">📊</span><span>進銷存報表</span></a>
          <a class="btn stock-tool" href="#/admin/shop/stall"><span class="stock-tool-icon" aria-hidden="true">🧾</span><span>出攤銷售統計</span></a>
          <a class="btn stock-tool" href="${data.ledgerUrl ? esc(data.ledgerUrl) : '#/admin/shop/ledger'}"${data.ledgerUrl ? ' target="_blank" rel="noopener"' : ''}><span class="stock-tool-icon" aria-hidden="true">💰</span><span>記帳</span></a>
          <a class="btn stock-tool" href="#/admin/shop/promos"><span class="stock-tool-icon" aria-hidden="true">🏷️</span><span>買多優惠</span></a>
          <a class="btn stock-tool" href="#/admin/shop/coupons"><span class="stock-tool-icon" aria-hidden="true">🎟️</span><span>優惠碼</span></a>
          <a class="btn stock-tool" href="#/admin/shop/count"><span class="stock-tool-icon" aria-hidden="true">📋</span><span>盤點</span></a>
          ${Api.adminWho().role === '總管理者' ? '<a class="btn stock-tool" href="#/admin/shop/year"><span class="stock-tool-icon" aria-hidden="true">📕</span><span>年度結帳</span></a>' : ''}
          ${edit ? '<a class="btn stock-tool" href="#/admin/shop/import"><span class="stock-tool-icon" aria-hidden="true">📥</span><span>匯入 Excel</span></a>' : ''}
        </div>
        <p class="hint">目前庫存＝進貨－出貨（團購一下單就扣，取消會還回去；開團選「限量照庫存」就照這個數字賣）。點商品可以修改（名稱、照片、規格、編號、分類）；停用的商品不能再加進新的團購。</p>`}`;
    flash = '';
    bindZoom(body);
    if (state.tab === 'orders') loadAllOrders(body.querySelector('[data-all-orders]'), guard);
    body.querySelectorAll('input[name=shoptab]').forEach((r) => r.addEventListener('change', () => { state.tab = r.value; renderList(body, guard, data, false); }));
    // 📜 進出紀錄：找品項（2026/11/4）；打的字每個都要有（空白隔開），下面寫幾筆、進出合計
    const rq = body.querySelector('[data-rec-q]');
    const recFilter = () => {
      const words = String(state.recQ || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
      let n = 0, sum = 0;
      body.querySelectorAll('[data-rec-s]').forEach((li) => {
        const hit = words.every((w) => li.dataset.recS.indexOf(w) !== -1);
        li.hidden = !hit;
        if (hit) { n++; sum += Number(li.dataset.recN) || 0; }
      });
      const s = body.querySelector('[data-rec-sum]');
      s.hidden = !words.length;
      s.textContent = words.length ? `找到 ${n} 筆，進出合計 ${sum > 0 ? '+' : ''}${sum}${st.records.length >= 300 ? '（只找最近 300 筆）' : ''}` : '';
      body.querySelector('[data-rec-none]').hidden = !(words.length && !n);
    };
    if (rq) { rq.addEventListener('input', () => { state.recQ = rq.value; recFilter(); }); recFilter(); }
    body.querySelectorAll('[data-product]').forEach((b) => b.addEventListener('click', () => {
      editProduct(st.products.find((p) => p.id === b.dataset.product), guard, () => showList(body, guard));
    }));
    body.querySelectorAll('[data-rec-edit]').forEach((b) => b.addEventListener('click', () => editRecord(st.records.find((x) => x.id === b.dataset.recEdit), st, guard, () => { AdminPage.clearMemo(); showList(body, guard); })));
    body.querySelectorAll('[data-rec-del]').forEach((b) => b.addEventListener('click', async () => {
      const r = st.records.find((x) => x.id === b.dataset.recDel);
      if (!(await Confirm.open({ title: '刪除這筆紀錄？', rows: [['商品', r.name], [r.type === '進' ? '進貨' : '出貨', r.method + ' ' + r.qty]], note: '記錯了才刪；庫存會跟著變。', confirmText: '刪除', danger: true }))) return;
      Busy.show('刪除中⋯');
      try { await Api.admin('adminShopStockDelete', { id: r.id }); Busy.hide(); AdminPage.clearMemo(); showList(body, guard); } catch (e) { Busy.hide(); if (!guard(e)) alert(e.message || '刪除失敗'); }
    }));
    const tb = body.querySelector('[data-to-buy]');
    if (tb) tb.addEventListener('click', () => toBuy(st.records.filter((r) => r.type === '進' && r.method === '初存' && !r.orderId), guard, (res) => {
      AdminPage.clearMemo();
      flash = AdminPage.notice(res.noCost.length ? 'error' : 'success', '改成買進了', `共 ${res.count} 筆、${money(res.amount)}，記帳補上 ${res.days} 筆進貨${res.noCost.length ? `；這幾樣沒有成本，金額是 0：${res.noCost.join('、')}（到紀錄按「修改」補金額）` : ''}`);
      showList(body, guard);
    }));
  }

  /**
   * 🔁 初存改成買進（2026/10/21）：勾花錢買的初存紀錄、選錢怎麼付 → 變成買進，記帳補進貨（同一天合成一筆）；庫存不變。
   */
  function toBuy(list, guard, done) {
    let pay = '零用金';
    const m = Modal.open(`
      <form class="modal-form" novalidate>
        <h2 class="modal-title">🔁 初存改成買進</h2>
        <p class="modal-note">勾<strong>花錢買的</strong>那幾筆。改好後記帳會補上「進貨」（同一天的合成一筆，日期照原本的），庫存數量不變。本來就有的貨就不要勾。</p>
        <div class="to-buy-tools"><button type="button" class="btn btn-small" data-all>全選</button><button type="button" class="btn btn-small" data-none>全不選</button></div>
        <ul class="to-buy-list">${list.map((r) => `<li><label class="check"><input type="checkbox" value="${esc(r.id)}"> <span><strong>${esc(r.code ? r.code + ' ' : '')}${esc(r.name)}</strong> ×${r.qty}<br><small class="muted">${esc(r.date)}・金額 ${money(r.amount)}${r.amount ? '' : '（沒有成本）'}</small></span></label></li>`).join('')}</ul>
        <div class="form-row"><span>💰 錢怎麼付</span>
          <div class="seg">${[['零用金', '💵 零用金'], ['銀行存款', '🏦 銀行'], ['應付帳款', '🧾 還沒付']].map(([v, l]) => `<label class="seg-item"><input type="radio" name="pay" value="${v}"${v === pay ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
        <p class="hint" data-sum>勾了 0 筆</p>
        <div class="form-error" data-error hidden></div>
        <div class="modal-actions">
          <button type="submit" class="btn btn-block btn-primary">改成買進</button>
          <button type="button" class="btn btn-block" data-close>返回</button>
        </div>
      </form>`);
    const f = m.el.querySelector('form');
    const boxes = () => [...f.querySelectorAll('.to-buy-list input')];
    const sum = () => {
      const picked = boxes().filter((c) => c.checked).map((c) => list.find((r) => r.id === c.value));
      f.querySelector('[data-sum]').textContent = `勾了 ${picked.length} 筆，共 ${money(picked.reduce((n, r) => n + (Number(r.amount) || 0), 0))}`;
    };
    f.addEventListener('change', (ev) => { if (ev.target.name === 'pay') pay = ev.target.value; sum(); });
    f.querySelector('[data-all]').addEventListener('click', () => { boxes().forEach((c) => { c.checked = true; }); sum(); });
    f.querySelector('[data-none]').addEventListener('click', () => { boxes().forEach((c) => { c.checked = false; }); sum(); });
    m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const ids = boxes().filter((c) => c.checked).map((c) => c.value);
      const err = f.querySelector('[data-error]');
      if (!ids.length) { err.textContent = '請勾要改的紀錄'; err.hidden = false; return; }
      m.el.setAttribute('data-locked', '');
      Busy.show('改成買進中⋯');
      try {
        const res = await Api.admin('adminShopStockToBuy', { ids, pay });
        Busy.hide();
        m.close();
        done(res);
      } catch (e) {
        Busy.hide();
        m.el.removeAttribute('data-locked');
        if (e.code === 'UNAUTHORIZED') { m.close(); guard(e); return; }
        err.textContent = e.message || '沒有改成功，請再試一次';
        err.hidden = false;
      }
    });
  }

  // ---------- 💰 記帳：開 Google 試算表「植素園記帳」（apps-script/LedgerSheet.gs） ----------

  async function showLedger(body, guard) {
    body.innerHTML = '<p class="panel-empty">載入中⋯</p>';
    let d;
    try { d = await Api.admin('adminShop', {}, true); } catch (e) { guard(e, body); return; }
    body.innerHTML = `
      <a class="btn back-btn" href="#/admin/shop">‹ 回團購</a>
      <h2>💰 記帳</h2>
      ${d.ledgerUrl ? `<p>記帳在 Google 試算表「植素園記帳」：一年一份，和「115年簡易記帳表格」一樣的格式，公式可以自己改。</p>
        <a class="btn btn-primary btn-block" href="${esc(d.ledgerUrl)}" target="_blank" rel="noopener">📗 打開今年的植素園記帳</a>
        ${Object.keys(d.ledgerUrls || {}).length > 1 ? `<div class="ledger-years">${Object.keys(d.ledgerUrls).sort().reverse().map((y) => `<a class="btn" href="${esc(d.ledgerUrls[y])}" target="_blank" rel="noopener">${Number(y) - 1911} 年</a>`).join('')}</div>` : ''}`
        : '<div class="notice"><p>「植素園記帳」Google 試算表還沒建好：每 10 分鐘同步時會自動建立，請等一下再重新整理。</p></div>'}
      <p class="hint">團購付款、取貨還沒付、出攤現場營業額、商品增加的買進會自動寫進試算表的「系統記帳」（幾秒內）；自己的收入、支出打在「手動記帳」。試算表只有建立的人看得到，要給管帳的人請在試算表按「共用」。</p>`;
  }

  // ---------- 👥 會員（植素園happy購登入的買家，規格 0.6.3） ----------

  async function showMembers(body, guard) {
    body.innerHTML = '<p class="panel-empty">載入中⋯</p>';
    let d;
    try { d = await Api.admin('adminShopMembers', {}); } catch (e) { guard(e, body); return; }
    const card = (m) => `<li class="shop-member">
      <details>
        <summary>
          <span class="shop-member-name"><strong>${esc(m.name || m.displayName || '（還沒填名字）')}</strong><small>${esc(m.provider)}${m.displayName && m.displayName !== m.name ? '・' + esc(m.displayName) : ''}</small></span>
          <span class="shop-member-sum">${m.orderCount} 張・${money(m.total)}<small>${m.lastOrder ? '最近 ' + esc(Fmt.shortDate(m.lastOrder.slice(0, 10))) : '還沒下單'}</small></span>
        </summary>
        <div class="shop-member-body">
          <p>${m.phone ? `<a class="btn btn-small tel-btn" href="tel:${esc(m.phone)}">📞 ${esc(m.phone)}</a>` : '<span class="muted">還沒填手機</span>'}${m.email ? ` <span class="muted">✉️ ${esc(m.email)}</span>` : ''}</p>
          ${m.addresses.length ? `<p class="admin-sub">🚚 地址簿</p><ul class="shop-member-addrs">${m.addresses.map((a) => `<li>${a.main ? '⭐ ' : ''}${esc(a.label || '地址')}：${esc(a.address)}${a.name || a.phone ? `（${esc([a.name, a.phone].filter(Boolean).join(' '))}）` : ''}</li>`).join('')}</ul>` : ''}
          ${m.orders.length ? `<p class="admin-sub">🧾 訂單</p><ul class="shop-member-orders">${m.orders.map((o) => `<li><a href="#/admin/shop/g/${encodeURIComponent(o.groupId)}">${esc(o.groupName || '團購')}</a>・${esc(Fmt.shortDate(String(o.createdAt).slice(0, 10)))}<br>${esc(itemsText(o.items))}｜${money(o.total)}｜${esc(o.method)}${o.paid ? '・已付' : ''}${o.picked ? '・已取貨' : ''}</li>`).join('')}</ul>` : ''}
          <p class="hint">加入 ${esc(String(m.createdAt).slice(0, 10))}・最後登入 ${esc(String(m.lastLogin).slice(0, 16))}</p>
        </div>
      </details>
    </li>`;
    const draw = (q) => {
      const list = d.members.filter((m) => !q || (m.name + m.displayName + m.phone).indexOf(q) !== -1);
      body.querySelector('[data-list]').innerHTML = list.length ? list.map(card).join('') : '<li class="panel-empty">找不到</li>';
    };
    body.innerHTML = `
      <a class="btn back-btn" href="#/admin/shop">‹ 回團購</a>
      <h2>👥 會員<span class="h2-sub">${d.members.length} 位</span></h2>
      <p class="hint">在「植素園happy購」用 LINE 或 Google 登入的買家。手機、地址、Email 只有登入後台看得到。</p>
      ${d.members.length ? '<input class="input" type="search" data-q placeholder="找名字或手機">' : ''}
      <ul class="shop-member-list" data-list></ul>`;
    draw('');
    const q = body.querySelector('[data-q]');
    if (q) q.addEventListener('input', () => draw(q.value.trim()));
  }

  // ---------- ➕ 商品增加／➖ 商品減少 ----------

  async function showStockForm(body, guard, type, giftGroup) {
    if (!canEdit()) { body.innerHTML = '<p class="panel-empty">這個帳號只能看。</p>'; return; }
    body.innerHTML = '<p class="panel-empty">載入中⋯</p>';
    let st;
    let gift = null; // 💝 關心道親：{ id, name, ids }（只列這次團購的商品，出貨方式預設贈送）
    try {
      st = await Api.admin('adminShopStock', {}, true);
      if (giftGroup) { const g = (await Api.admin('adminShopGroup', { id: giftGroup }, true)).group; gift = { id: g.id, name: g.name, ids: g.items.map((it) => it.id) }; }
    } catch (e) { guard(e, body); return; }
    const isIn = type === 'in';
    const methods = isIn ? st.inMethods : st.outMethods;
    let products = st.products.filter((p) => (p.active || !isIn) && (!gift || gift.ids.includes(p.id)));
    const backTo = gift ? `#/admin/shop/g/${encodeURIComponent(gift.id)}` : '#/admin/shop';
    const blank = () => ({ id: '', option: '', qty: '', cost: '', price: '', amount: '', method: isIn ? '買進' : gift ? '贈送' : '售出', note: gift ? '關心道親' : '' });
    const variantStock = (p, o) => { const v = (p.variants || []).find((x) => x.option === o); return v ? v.stock : 0; };
    let date = st.today; // 這次的日期（可以補登以前的）
    let pay = '零用金'; // 買進怎麼付（記帳自動記進貨）
    let usePromo = true; // 售出套用買多優惠
    /** 這次售出的商品有在哪些買多優惠裡 */
    const promosHere = () => (st.promos || []).filter((p) => rows.some((r) => r.id && r.method === '售出' && p.productIds.includes(r.id)));
    const rows = [blank()];
    /** 帶入成本、售價：規格有填用規格的，沒有用商品的 */
    const setPrices = (r, p) => {
      const o = p && p.options && r.option ? p.options.options.find((x) => x.name === r.option) : null;
      const cost = o && o.cost !== null && o.cost !== undefined ? o.cost : p ? p.cost : null;
      r.cost = cost !== null && cost !== undefined ? String(cost) : '';
      r.price = o && o.price !== null ? String(o.price) : p ? String(p.price) : '';
    };
    const draw = (err) => {
      body.innerHTML = `
        <a class="btn back-btn" href="${backTo}">‹ 回${gift ? esc(gift.name) : '團購'}</a>
        <h2>${isIn ? '➕ 商品增加（進貨）' : gift ? '💝 關心道親' : '➖ 商品減少（出貨）'}</h2>
        <p class="hint">${isIn ? '一次可以填好幾樣。填的成本價、售價會變成商品現在的價格。' : gift ? `送出去關心的，從庫存扣掉，記成「商品減少」的<b>贈送</b>（進銷存算在其他減，不算營業額）。只列「${esc(gift.name)}」的商品；備註可以寫送給誰。` : '一次可以填好幾樣。大家在團購下單、取貨打勾的，會自動記「售出」，不用再填。'}</p>
        <form class="admin-form stock-form" novalidate>
          <label class="form-row stock-date"><span>日期（補登以前的可以改）</span><input class="input" type="date" name="date" max="${esc(st.today)}" value="${esc(date)}"></label>
          ${rows.map((r, i) => { const p = products.find((x) => x.id === r.id); return `
          <fieldset class="form-block stock-line">
            <legend>第 ${i + 1} 列${rows.length > 1 ? `<button type="button" class="btn btn-small btn-quiet-danger stock-line-del" data-del="${i}">刪除這列</button>` : ''}</legend>
            <div class="stock-line-top">
              <span class="stock-line-img">${p ? thumb(p.photo, p.name) : '<span class="shop-thumb shop-noimg" aria-hidden="true">🌿</span>'}</span>
              <label class="form-row stock-line-pick"><span>編號／商品</span><select class="input" data-k="id" data-i="${i}"><option value="">（選商品）</option>${isIn ? '<option value="__new">🆕 新商品（還沒在清單上的）</option>' : ''}${products.map((x) => `<option value="${esc(x.id)}"${x.id === r.id ? ' selected' : ''}>${esc(x.code || '—')}　${esc(x.name)}（庫存 ${x.stock}）</option>`).join('')}</select></label>
            </div>
            ${p && p.options ? `<label class="form-row"><span>${esc(p.options.label)}</span><select class="input" data-k="option" data-i="${i}"><option value="">（選${esc(p.options.label)}）</option>${p.options.options.map((o) => `<option value="${esc(o.name)}"${o.name === r.option ? ' selected' : ''}>${esc(o.name)}（庫存 ${variantStock(p, o.name)}）</option>`).join('')}</select></label>` : ''}
            <div class="stock-line-grid">
              <label class="form-row"><span>成本價</span><input class="input" data-k="cost" data-i="${i}" inputmode="numeric" maxlength="6" value="${esc(r.cost)}" placeholder="元"></label>
              <label class="form-row"><span>售價</span><input class="input" data-k="price" data-i="${i}" inputmode="numeric" maxlength="6" value="${esc(r.price)}" placeholder="元"></label>
              <label class="form-row"><span>數量</span><input class="input" data-k="qty" data-i="${i}" inputmode="numeric" maxlength="5" value="${esc(r.qty)}" placeholder="${p ? esc(p.unit || '份') : ''}"></label>
              <label class="form-row"><span>${isIn ? '進貨方式' : '出貨方式'}</span><select class="input" data-k="method" data-i="${i}">${methods.map((m) => `<option${m === r.method ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
              <label class="form-row"><span>金額（選填）</span><input class="input" data-k="amount" data-i="${i}" inputmode="numeric" maxlength="7" value="${esc(r.amount)}" placeholder="${(Number(r.qty) || 0) * (Number(isIn || r.method !== '售出' ? r.cost : r.price) || 0) || '總價'}"></label>
            </div>
            <p class="hint stock-line-hint">填了金額（總價）會自動算單價；空白＝數量×單價。${isIn ? '' : '折讓、價差：數量填 0、只填金額。'}</p>
            <label class="form-row"><span>備註（選填）</span><input class="input" data-k="note" data-i="${i}" maxlength="100" value="${esc(r.note)}" placeholder="${isIn ? '例：向○○農場買' : '例：運送時壓壞'}"></label>
          </fieldset>`; }).join('')}
          <button type="button" class="btn btn-block" data-add-row>＋ 加一列</button>
          ${isIn && rows.some((r) => r.method === '買進') ? `<div class="form-row stock-pay"><span>💰 買進的錢怎麼付（記帳會自動記一筆「進貨」）</span>
            <div class="seg">${[['零用金', '💵 零用金'], ['銀行存款', '🏦 銀行'], ['應付帳款', '🧾 還沒付']].map(([v, l]) => `<label class="seg-item"><input type="radio" name="pay" value="${v}"${pay === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>` : ''}
          ${!isIn && promosHere().length ? `<label class="check stock-promo"><input type="checkbox" name="promo"${usePromo ? ' checked' : ''}> 🏷️ 套用買多優惠（${promosHere().map((p) => esc(p.name)).join('、')}）<small>存檔時照件數自動扣，和大家在購物車買的算法一樣</small></label>` : ''}
          ${err ? `<div class="form-error">${err}</div>` : ''}
          <div class="admin-actions">
            <button type="submit" class="btn btn-primary">存檔（${rows.filter((r) => r.id).length} 樣）</button>
            <a class="btn" href="${backTo}">返回</a>
          </div>
        </form>`;
      bindZoom(body);
      const f = body.querySelector('form');
      f.elements.date.addEventListener('change', () => { date = f.elements.date.value || st.today; });
      f.querySelectorAll('input[name=pay]').forEach((x) => x.addEventListener('change', () => { pay = x.value; }));
      const pc = f.querySelector('input[name=promo]');
      if (pc) pc.addEventListener('change', () => { usePromo = pc.checked; });
      f.querySelectorAll('[data-k]').forEach((x) => x.addEventListener(x.tagName === 'SELECT' ? 'change' : 'input', () => {
        const r = rows[Number(x.dataset.i)];
        r[x.dataset.k] = x.value;
        if (x.dataset.k === 'method') draw();
        if (x.dataset.k === 'id' && x.value === '__new') {
          // 新商品：跳出商品表單（不填數量），存好帶回這一列（2026/10/21 新增商品併進商品增加）
          r.id = '';
          x.value = '';
          editProduct(null, guard, async (np) => {
            if (!np || !np.id) return;
            try {
              const again = await Api.admin('adminShopStock', {}, true);
              products = again.products.filter((p) => p.active);
            } catch (e) { if (e.code === 'UNAUTHORIZED') { guard(e); return; } }
            const p = products.find((y) => y.id === np.id);
            r.id = np.id;
            r.option = p && p.options && p.options.options.length === 1 ? p.options.options[0].name : '';
            setPrices(r, p);
            draw();
          });
          return;
        }
        if (x.dataset.k === 'id') {
          // 選了商品：帶入商品現在的成本、售價（有規格的選了規格再帶）
          const p = products.find((y) => y.id === x.value);
          r.option = p && p.options && p.options.options.length === 1 ? p.options.options[0].name : '';
          setPrices(r, p);
          draw();
        }
        if (x.dataset.k === 'option') { setPrices(r, products.find((y) => y.id === r.id)); draw(); }
      }));
      f.querySelectorAll('[data-del]').forEach((x) => x.addEventListener('click', () => { rows.splice(Number(x.dataset.del), 1); draw(); }));
      f.querySelector('[data-add-row]').addEventListener('click', () => { rows.push(blank()); draw(); const sel = body.querySelectorAll('[data-k="id"]'); sel[sel.length - 1].focus(); });
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        Busy.show('存檔中⋯');
        try {
          const res = await Api.admin('adminShopStockMove', { type, pay, promo: !isIn && usePromo && promosHere().length > 0, rows: rows.filter((r) => r.id).map((r) => Object.assign({ date }, r)) });
          Busy.hide();
          AdminPage.clearMemo();
          state.tab = 'stock';
          flash = res.warnings.length ? AdminPage.notice('error', '已存檔，請注意', res.warnings.join('；'))
            : AdminPage.notice('success', isIn ? '進貨記好了' : gift ? '💝 關心道親記好了' : '出貨記好了', `共 ${res.count} 樣${res.promo && res.promo.discount ? `；🏷️ 買多優惠扣了 ${res.promo.discount} 元（${res.promo.names.join('、')}）` : ''}`);
          location.hash = backTo;
        } catch (e) {
          Busy.hide();
          if (e.code === 'UNAUTHORIZED') { guard(e); return; }
          draw(`<strong>${esc(e.message)}</strong>${(e.details || []).map((d) => '<br>' + esc(d.message)).join('')}`);
        }
      });
    };
    draw();
  }

  /** 修改一筆手動的進出紀錄（記錯時）：日期、規格、數量、方式、單價、金額、備註 */
  function editRecord(r, st, guard, after) {
    const p = st.products.find((x) => x.id === r.productId);
    const isIn = r.type === '進';
    const sale = !isIn && r.method === '售出';
    const methods = isIn ? st.inMethods : st.outMethods;
    const m = Modal.open(`
      <form class="modal-form admin-form" novalidate>
        <h2 class="modal-title">修改${isIn ? '進貨' : '出貨'}紀錄</h2>
        <p class="modal-note">${esc((r.code ? r.code + ' ' : '') + (p ? p.name : r.name))}</p>
        <label class="form-row"><span>日期</span><input class="input" type="date" name="date" max="${esc(st.today)}" value="${esc(r.date)}"></label>
        ${p && p.options ? `<label class="form-row"><span>${esc(p.options.label)}</span><select class="input" name="option">${r.option ? '' : '<option value="">（未分規格）</option>'}${p.options.options.map((o) => `<option value="${esc(o.name)}"${o.name === r.option ? ' selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>` : ''}
        <div class="shop-two">
          <label class="form-row"><span>數量</span><input class="input" name="qty" inputmode="numeric" maxlength="5" value="${esc(r.qty)}"></label>
          <label class="form-row"><span>${isIn ? '進貨方式' : '出貨方式'}</span><select class="input" name="method">${methods.map((x) => `<option${x === r.method ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
        </div>
        <div class="shop-two">
          <label class="form-row"><span>${sale ? '售價' : '成本價'}（單價）</span><input class="input" name="unit" inputmode="numeric" maxlength="6" value="${esc(sale ? (r.price === null ? '' : r.price) : (r.cost === null ? '' : r.cost))}"></label>
          <label class="form-row"><span>金額（空白＝數量×單價）</span><input class="input" name="amount" inputmode="numeric" maxlength="7" value="" placeholder="${esc(r.amount)}"></label>
        </div>
        <label class="form-row"><span>備註</span><input class="input" name="note" maxlength="100" value="${esc(r.note)}"></label>
        <div class="form-error" data-error hidden></div>
        <div class="modal-actions">
          <button type="submit" class="btn btn-block btn-primary">存檔</button>
          <button type="button" class="btn btn-block" data-close>返回</button>
        </div>
      </form>`);
    const f = m.el.querySelector('form');
    const box = f.querySelector('[data-error]');
    m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      Busy.show('存檔中⋯');
      try {
        const unit = f.elements.unit.value.trim();
        const method = f.elements.method.value;
        const isSale = !isIn && method === '售出';
        await Api.admin('adminShopStockUpdate', { id: r.id, record: { date: f.elements.date.value, option: f.elements.option ? f.elements.option.value : r.option, qty: f.elements.qty.value.trim(), method,
          cost: isSale ? '' : unit, price: isSale ? unit : '', amount: f.elements.amount.value.trim(), note: f.elements.note.value } });
        Busy.hide();
        m.close();
        after();
      } catch (e) {
        Busy.hide();
        if (e.code === 'UNAUTHORIZED') { m.close(); guard(e); return; }
        box.innerHTML = `<strong>${esc(e.message)}</strong>${(e.details || []).map((d) => '<br>' + esc(d.message)).join('')}`;
        box.hidden = false;
      }
    });
  }

  /** 商品縮圖（點了放大）；沒照片顯示 🌿 */
  function thumb(photo, name, cls) {
    return photo
      ? `<button type="button" class="shop-thumb${cls ? ' ' + cls : ''}" data-zoom="${esc(Api.fileUrl(photo))}" data-cap="${esc(name)}" aria-label="放大看${esc(name)}的照片"><img src="${esc(Api.fileUrl(photo))}" alt="" loading="lazy"></button>`
      : `<span class="shop-thumb shop-noimg${cls ? ' ' + cls : ''}" aria-hidden="true">🌿</span>`;
  }

  function bindZoom(root) {
    root.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); Modal.image(b.dataset.zoom, b.dataset.cap); }));
  }

  /** 照片縮小成長邊 1200px 的 JPEG，回傳 base64（不含 data: 開頭） */
  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k);
        c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('這張照片讀不出來，請換 jpg 或 png')); };
      img.src = url;
    });
  }

  function editProduct(p, guard, after) {
    const v = p || { name: '', price: '', cost: null, unit: '', description: '', photo: '', photos: [], options: null, active: true, order: 0 };
    // 照片：第一張是封面（商品卡片），其他在商品頁左右滑；最多 6 張
    let photos = (v.photos && v.photos.length ? v.photos : [v.photo]).filter(Boolean);
    // 規格：{ label, options: [{ name, price }] }
    // 有規格：每個規格填售價、成本、數量（上面的價格、成本藏起來）；數量＝新增時初存、修改時改成這個數量（差多少記盤盈／盤虧）
    const stockOf = (o) => { const x = (v.variants || []).find((y) => y.option === o); return x ? String(x.stock) : ''; };
    const opt = { label: v.options ? v.options.label : '', rows: v.options ? v.options.options.map((o) => ({ name: o.name, was: o.name, price: o.price === null ? String(v.price) : String(o.price),
      cost: o.cost !== null && o.cost !== undefined ? String(o.cost) : v.cost !== null && v.cost !== undefined ? String(v.cost) : '', stock: p ? stockOf(o.name) : '', stock0: p ? stockOf(o.name) : '', barcode: o.barcode || '' })) : [] };
    const baseStock0 = p && !v.options ? String(v.stock || 0) : '';
    const m = Modal.open(`
      <form class="modal-form admin-form" novalidate>
        <h2 class="modal-title">${p ? '修改商品' : '新增商品'}</h2>
        <div class="shop-two">
          <label class="form-row"><span>編號（空白＝照分類自動給）</span><input class="input" name="code" maxlength="20" value="${esc(v.code || '')}" placeholder="例：A001"></label>
          <label class="form-row"><span>分類</span><input class="input" name="category" maxlength="10" list="shop-cats" value="${esc(v.category || '')}" placeholder="例：國內食品"><datalist id="shop-cats"><option value="國內食品">A</option><option value="國外食品">B</option><option value="用品">C</option></datalist></label>
        </div>
        <div class="shop-two">
          <label class="form-row"><span>名稱</span><input class="input" name="name" maxlength="40" value="${esc(v.name)}" placeholder="例：手工豆腐"></label>
        </div>
        <div data-base-price>
          <div class="shop-two">
            <label class="form-row"><span>價格（元）</span><input class="input" name="price" inputmode="numeric" maxlength="6" value="${esc(v.price)}" placeholder="例：60"></label>
            <label class="form-row"><span>成本（元，選填；只有後台看得到）</span><input class="input" name="cost" inputmode="numeric" maxlength="6" value="${esc(v.cost === null || v.cost === undefined ? '' : v.cost)}" placeholder="例：35" data-cost></label>
          </div>
          <p class="hint" data-margin></p>
          <div class="form-row"><span>條碼（選填；擺攤掃條碼收銀用）</span><div class="barcode-in"><input class="input" name="barcode" maxlength="30" autocomplete="off" value="${esc(v.barcode || '')}" placeholder="包裝上的條碼數字"><button type="button" class="btn btn-small" data-scan-to="barcode">📷 掃</button></div></div>
          ${p ? `<label class="form-row"><span>目前庫存（改了會自動記盤盈／盤虧）</span><input class="input" name="stock" inputmode="numeric" maxlength="6" value="${esc(baseStock0)}" placeholder="例：20"></label>` : '<p class="hint">數量存好後在「商品增加」那一列填（買進的會自動記帳）。</p>'}
        </div>
        <p class="hint" data-opt-note hidden>有規格：售價、成本${p ? '、庫存' : ''}填在下面每個規格。</p>
        <label class="form-row"><span>單位（選填）</span><input class="input" name="unit" maxlength="6" value="${esc(v.unit)}" placeholder="例：盒、罐、包"></label>
        <label class="form-row"><span>說明（選填）</span><textarea class="input textarea" name="description" rows="3" maxlength="300" placeholder="例：當天現做，冷藏 3 天">${esc(v.description)}</textarea></label>
        <div class="form-row"><span>照片（選填，最多 6 張；第一張是封面）</span>
          <div class="shop-photos-edit" data-photo-box></div>
          <label class="btn btn-small" data-photo-add>📷 加照片<input type="file" accept="image/*" multiple hidden data-photo></label>
        </div>
        <fieldset class="form-block shop-opt-block"><legend>規格（選填，例：口味、大小）</legend>
          <label class="form-row"><span>規格名稱</span><input class="input" name="optLabel" maxlength="10" value="${esc(opt.label)}" placeholder="例：口味"></label>
          <div data-opt-rows></div>
          <button type="button" class="btn btn-small" data-opt-add>＋ 加一個選項</button>
          <p class="hint">有填選項的話，大家下單要選一個；每個選項的庫存分開算。${p ? '庫存＝目前庫存，改了會自動記盤盈／盤虧。' : '數量存好後在「商品增加」選口味填。'}限量、每人最多照商品算（各選項加總）。</p>
        </fieldset>
        <label class="form-row"><span>排序（小的在前）</span><input class="input" name="order" inputmode="numeric" maxlength="4" value="${esc(v.order || 0)}"></label>
        ${p ? `<label class="check"><input type="checkbox" name="active"${v.active ? ' checked' : ''}> 啟用（取消勾選＝停用）</label>` : ''}
        <div class="form-error" data-error hidden></div>
        <div class="modal-actions">
          <button type="submit" class="btn btn-block btn-primary">存檔</button>
          <button type="button" class="btn btn-block" data-close>返回</button>
          ${p && !p.active ? '<button type="button" class="btn btn-block btn-quiet-danger" data-del-product>🗑️ 刪除這個商品</button>' : ''}
        </div>
        ${p && p.active ? '<p class="hint">要刪除：先取消勾選「啟用」存檔，停用後這裡會出現刪除按鈕。</p>' : ''}
      </form>`);
    const f = m.el.querySelector('form');
    const box = f.querySelector('[data-error]');
    const delBtn = f.querySelector('[data-del-product]');
    if (delBtn) delBtn.addEventListener('click', async () => {
      if (!(await Confirm.open({ title: '刪除這個商品？', rows: [['商品', (p.code ? p.code + ' ' : '') + p.name]], note: '刪除後不能復原。以前的訂單、進出紀錄會留著。', confirmText: '刪除', danger: true }))) return;
      Busy.show('刪除中⋯');
      try {
        await Api.admin('adminShopDeleteProduct', { id: p.id });
        Busy.hide();
        m.close();
        AdminPage.clearMemo();
        after();
      } catch (e) {
        Busy.hide();
        if (e.code === 'UNAUTHORIZED') { m.close(); guard(e); return; }
        box.textContent = e.message || '刪除失敗';
        box.hidden = false;
      }
    });
    const drawPhoto = () => {
      const pb = f.querySelector('[data-photo-box]');
      pb.innerHTML = photos.length ? photos.map((id, i) => `<div class="shop-photo-item">${thumb(id, f.elements.name.value || '商品', 'shop-thumb')}${i === 0 ? '<span class="shop-photo-cover">封面</span>' : `<button type="button" class="link-btn" data-photo-first="${i}">設成封面</button>`}<button type="button" class="shop-photo-del" data-photo-del="${i}" aria-label="拿掉這張">×</button></div>`).join('') : '<span class="muted">還沒有照片</span>';
      bindZoom(pb);
      pb.querySelectorAll('[data-photo-del]').forEach((b) => b.addEventListener('click', () => { photos.splice(Number(b.dataset.photoDel), 1); drawPhoto(); }));
      pb.querySelectorAll('[data-photo-first]').forEach((b) => b.addEventListener('click', () => { const i = Number(b.dataset.photoFirst); photos.unshift(photos.splice(i, 1)[0]); drawPhoto(); }));
      f.querySelector('[data-photo-add]').hidden = photos.length >= 6;
    };
    drawPhoto();
    // 規格選項：名稱、售價、成本、數量
    const drawOpts = () => {
      const box2 = f.querySelector('[data-opt-rows]');
      box2.innerHTML = opt.rows.map((r, i) => `<div class="shop-opt-card">
        <div class="shop-opt-top"><input class="input" data-opt="name" data-i="${i}" maxlength="20" value="${esc(r.name)}" placeholder="例：甘梅" aria-label="選項名稱"><button type="button" class="shop-photo-del" data-opt-del="${i}" aria-label="刪除這個選項">×</button></div>
        <div class="shop-opt-nums">
          <label><span>售價</span><input class="input" data-opt="price" data-i="${i}" inputmode="numeric" maxlength="6" value="${esc(r.price)}" placeholder="元"></label>
          <label><span>成本</span><input class="input" data-opt="cost" data-i="${i}" inputmode="numeric" maxlength="6" value="${esc(r.cost)}" placeholder="元"></label>
          ${p && r.was ? `<label><span>庫存</span><input class="input" data-opt="stock" data-i="${i}" inputmode="numeric" maxlength="6" value="${esc(r.stock)}" placeholder="0"></label>` : ''}
        </div>
        <div class="barcode-in"><input class="input" data-opt="barcode" data-i="${i}" maxlength="30" autocomplete="off" value="${esc(r.barcode || '')}" placeholder="條碼（選填）" aria-label="條碼"><button type="button" class="btn btn-small" data-scan-opt="${i}">📷 掃</button></div></div>`).join('');
      box2.querySelectorAll('[data-opt]').forEach((x) => x.addEventListener('input', () => { opt.rows[Number(x.dataset.i)][x.dataset.opt] = x.value; if (x.dataset.opt === 'name') syncBase(); }));
      box2.querySelectorAll('[data-scan-opt]').forEach((b) => b.addEventListener('click', () => scanInto((code) => { const i = Number(b.dataset.scanOpt); opt.rows[i].barcode = code; box2.querySelector(`[data-opt="barcode"][data-i="${i}"]`).value = code; })));
      box2.querySelectorAll('[data-opt-del]').forEach((b) => b.addEventListener('click', () => { opt.rows.splice(Number(b.dataset.optDel), 1); drawOpts(); syncBase(); }));
    };
    // 📷 掃一個條碼填進去（2026/12/8）
    const scanInto = (set) => {
      BarcodeScan.open({ title: '掃商品的條碼', doneText: '返回', over: true, onCode: (code, s) => { s.hit(true); set(code); s.close(); } });
    };
    f.querySelector('[data-scan-to]').addEventListener('click', () => scanInto((code) => { f.elements.barcode.value = code; }));
    // 有規格時藏起上面的價格、成本、數量
    const syncBase = () => {
      const has = opt.rows.some((r) => r.name.trim());
      f.querySelector('[data-base-price]').hidden = has;
      f.querySelector('[data-opt-note]').hidden = !has;
    };
    drawOpts();
    syncBase();
    f.querySelector('[data-opt-add]').addEventListener('click', () => {
      // 新選項先帶上面（或前一個選項）的售價、成本
      const prev = opt.rows[opt.rows.length - 1];
      opt.rows.push({ name: '', was: '', price: prev ? prev.price : f.elements.price.value.trim(), cost: prev ? prev.cost : f.elements.cost.value.trim(), stock: '', stock0: '' });
      drawOpts();
      const last = f.querySelectorAll('[data-opt="name"]');
      last[last.length - 1].focus();
    });
    // 一份賺多少：價格、成本都填了才算
    const drawMargin = () => {
      const price = Number(f.elements.price.value.trim());
      const cost = f.elements.cost.value.trim();
      const el = f.querySelector('[data-margin]');
      el.textContent = cost !== '' && /^\d+$/.test(cost) && price ? `一份賺 ${price - Number(cost)} 元（毛利率 ${Math.round((price - Number(cost)) / price * 100)}%）` : '';
      el.hidden = !el.textContent;
    };
    f.elements.price.addEventListener('input', drawMargin);
    f.elements.cost.addEventListener('input', drawMargin);
    drawMargin();
    f.querySelector('[data-photo]').addEventListener('change', async (ev) => {
      const files = [...ev.target.files].slice(0, 6 - photos.length);
      ev.target.value = '';
      if (!files.length) return;
      Busy.show('上傳中⋯');
      try {
        for (const file of files) {
          const data = await shrinkImage(file);
          photos.push((await Api.admin('adminUploadFile', { mime: 'image/jpeg', name: file.name, data })).id);
        }
        Busy.hide();
        drawPhoto();
      } catch (e) {
        Busy.hide();
        if (e.code === 'UNAUTHORIZED') { m.close(); guard(e); return; }
        box.textContent = e.message || '上傳失敗';
        box.hidden = false;
      }
    });
    m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      Busy.show('存檔中⋯');
      try {
        const saved = await Api.admin('adminShopSaveProduct', { product: {
          id: p ? p.id : '', code: f.elements.code.value.trim(), category: f.elements.category.value.trim(), name: f.elements.name.value, unit: f.elements.unit.value,
          ...(opt.rows.some((r) => r.name.trim()) ? { price: '', cost: '' } : { price: f.elements.price.value.trim(), cost: f.elements.cost.value.trim(), barcode: f.elements.barcode.value.trim(), stock: f.elements.stock && f.elements.stock.value.trim() !== baseStock0 ? f.elements.stock.value.trim() : '' }),
          description: f.elements.description.value, photo: photos[0] || '', photos: photos.slice(1), order: f.elements.order.value.trim(), active: f.elements.active ? f.elements.active.checked : true,
          options: { label: f.elements.optLabel.value.trim(), options: opt.rows.filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), was: r.was || '', price: String(r.price).trim(), cost: String(r.cost).trim(), barcode: String(r.barcode || '').trim(), stock: String(r.stock).trim() !== r.stock0 ? String(r.stock).trim() : '' })) }
        } });
        Busy.hide();
        m.close();
        AdminPage.clearMemo();
        after(saved && saved.product); // 商品增加裡建的新商品：帶回那一列
      } catch (e) {
        Busy.hide();
        if (e.code === 'UNAUTHORIZED') { m.close(); guard(e); return; }
        box.innerHTML = `<strong>${esc(e.message)}</strong>${(e.details || []).map((d) => '<br>' + esc(d.message)).join('')}`;
        box.hidden = false;
      }
    });
  }

  // ---------- 開團、修改團購 ----------

  async function showForm(body, guard, id, fromId) {
    if (!canEdit()) { body.innerHTML = '<p class="panel-empty">這個帳號只能看，不能開團。</p>'; return; }
    body.innerHTML = '<p class="panel-empty">載入中⋯</p>';
    let base;
    let detail = null;
    try {
      base = await Api.admin('adminShop', {}, true);
      if (id || fromId) detail = await Api.admin('adminShopGroup', { id: id || fromId }, true);
    } catch (e) { guard(e, body); return; }
    const g = detail ? detail.group : null;
    const v = {
      name: g ? (id ? g.name : g.name + '（新）') : '', description: g ? g.description : '', deadline: g && id ? g.deadline : '',
      pickups: g && id ? g.pickups.map((p) => p.custom ? p : Object.assign({}, p, { custom: false })) : [], payInfo: g ? g.payInfo : '', status: g && id ? g.status : '開放',
      bank: (g && g.bank) || (base && base.lastBank) || { bank: '', branch: '', account: '', holder: '' }, // 匯款帳號（分欄；開新團帶入上次的）
      items: g ? g.itemSettings : [],
      web: g && id ? !!g.web : true, // 也放到團購網頁（新開團、另存預設勾）
      // 領貨方式（2026/11/3）：新開團三種都勾；自取地點帶上一次填的
      methods: g ? g.methods : ['出攤', '自取', '配送'], spots: g && g.spots.length ? g.spots : (base && base.lastSpots) || [], deliveryNote: g ? g.deliveryNote || '' : window.SITE.shopDeliveryNote || '',
      // 2026/11/3 起不再用賣貨便開團（有配送了）：一律在行事曆下單；只有修改以前的賣貨便團購才是賣貨便（另存成新團購改成行事曆）
      mode: g && id && g.link ? '賣貨便' : '行事曆', link: g ? g.link || '' : '', cover: g ? g.cover || '' : ''
    };
    let cover = v.cover;
    const setting = (pid) => v.items.find((x) => x.id === pid);
    const products = base.products.filter((p) => p.active || setting(p.id));
    // 「從行事曆加」的選單：植素園工作坊的出攤排前面，再來是其他活動（今天起 180 天）
    const duties = base.duties.slice().sort((a, b) => ((b.category === '植素') - (a.category === '植素')) || (a.date < b.date ? -1 : 1));
    body.innerHTML = `
      <a class="btn back-btn" href="#/admin/shop">‹ 回團購</a>
      <h2>${id ? '修改團購' : '開團'}</h2>
      <form class="admin-form shop-form" novalidate>
        <input type="hidden" name="mode" value="${v.mode}">
        ${v.mode === '賣貨便' ? `<fieldset class="form-block"><legend>🛒 賣貨便（以前用賣貨便開的團購）</legend>
          <div>
            <label class="form-row"><span>賣貨便賣場連結</span><input class="input" name="link" type="url" inputmode="url" value="${esc(v.link)}" placeholder="https://myship.7-11.com.tw/⋯"></label>
            <p class="hint">先在 7-ELEVEN 賣貨便建好賣場，按「分享賣場」複製連結貼在這裡。大家按「到賣貨便下單」就會打開賣場，下單、付款、取貨都在賣貨便，這裡不用選商品和取貨場次。</p>
          </div>
        </fieldset>` : ''}
        <fieldset class="form-block"><legend>基本資料</legend>
          <label class="form-row"><span>名稱</span><input class="input" name="name" maxlength="40" value="${esc(v.name)}" placeholder="例：十月植素園團購"></label>
          <label class="form-row"><span>說明（選填，大家看得到）</span><textarea class="input textarea" name="description" rows="3" maxlength="500" placeholder="例：這次有新鮮的手工豆腐和果醬 🌿">${esc(v.description)}</textarea></label>
          <label class="form-row"><span>截止時間（過了就不能下單、改單）</span><input class="input" type="datetime-local" name="deadline" value="${esc(v.deadline.replace(' ', 'T'))}"></label>
          <div class="form-row"><span>封面照片（選填，例如商品合照；團購頁、官網會顯示）</span>
            <div class="shop-photo" data-cover-box></div>
            <label class="btn btn-small">📷 選照片<input type="file" accept="image/*" hidden data-cover></label></div>
          <div class="form-row shop-bank" data-for-mode="行事曆"${v.mode === '行事曆' ? '' : ' hidden'}><span>🏦 匯款帳號（只在下單後、我的訂單給選轉帳的人看）</span>
            <div class="shop-two">
              <label class="form-row"><span>銀行名稱</span><input class="input" name="bankName" maxlength="30" value="${esc(v.bank.bank)}" placeholder="例：○○銀行"></label>
              <label class="form-row"><span>分行名稱</span><input class="input" name="bankBranch" maxlength="30" value="${esc(v.bank.branch)}" placeholder="例：○○分行"></label>
            </div>
            <div class="shop-two">
              <label class="form-row"><span>銀行帳號</span><input class="input" name="bankAccount" inputmode="numeric" maxlength="20" value="${esc(v.bank.account)}" placeholder="數字，可以有 -"></label>
              <label class="form-row"><span>戶名</span><input class="input" name="bankHolder" maxlength="40" value="${esc(v.bank.holder)}"></label>
            </div></div>
          <label class="form-row" data-for-mode="行事曆"${v.mode === '行事曆' ? '' : ' hidden'}><span>付款補充說明（選填）</span><textarea class="input textarea" name="payInfo" rows="2" maxlength="300" placeholder="例：轉好記得按「通知小編」填末五碼">${esc(v.payInfo)}</textarea></label>
          ${id ? `<div class="form-row"><span>狀態</span><div class="seg">${['開放', '結束'].map((s) => `<label class="seg-item"><input type="radio" name="status" value="${s}"${v.status === s ? ' checked' : ''}><span>${s === '結束' ? '結束（大家看不到了）' : '開放'}</span></label>`).join('')}</div></div>` : ''}
        </fieldset>
        <fieldset class="form-block" data-for-mode="行事曆"${v.mode === '行事曆' ? '' : ' hidden'}><legend>領貨方式（勾這次可以用的）</legend>
          <div class="shop-methods">${[['出攤', '🌿 植素園出攤領貨'], ['自取', '🏠 自取'], ['配送', '🚚 配送']].map(([m, l]) => `<label class="check"><input type="checkbox" name="method" value="${m}"${v.methods.indexOf(m) !== -1 ? ' checked' : ''}> ${l}</label>`).join('')}</div>
          <div class="shop-method-box" data-method-box="出攤"${v.methods.indexOf('出攤') !== -1 ? '' : ' hidden'}>
          <p class="shop-method-title">🌿 取貨場次（大家選哪一場取貨；一場都沒有＝出攤時再說）</p>
          <div data-picks>${v.pickups.map(pickRow).join('')}</div>
          <div class="shop-pick-add"><button type="button" class="btn btn-small" data-add-pick>＋ 再加一場</button>
          ${duties.length ? `<select class="input" data-add-duty aria-label="從行事曆的活動加"><option value="">📅 從行事曆的活動加⋯</option>${duties.map((d) => `<option value="${esc(d.id)}">${esc(Fmt.shortDate(d.date))}${d.startTime ? ' ' + esc(d.startTime) : ''} ${esc(d.name)}${d.location ? '・' + esc(d.location) : ''}</option>`).join('')}</select>` : ''}</div>
          </div>
          <div class="shop-method-box" data-method-box="自取"${v.methods.indexOf('自取') !== -1 ? '' : ' hidden'}>
            <p class="shop-method-title">🏠 自取地點（大家選自取時看得到地址）</p>
            <div data-spots>${(v.spots.length ? v.spots : [{ name: '', address: '', note: '' }]).map(spotRow).join('')}</div>
            <button type="button" class="btn btn-small" data-add-spot>＋ 再加一個地點</button>
          </div>
          <div class="shop-method-box" data-method-box="配送"${v.methods.indexOf('配送') !== -1 ? '' : ' hidden'}>
            <p class="shop-method-title">🚚 配送（客人填地址或 7-11 門市、方便的時間；運費寫在配送說明）</p>
            <label class="form-row"><span>配送說明（選填，大家看得到）</span><textarea class="input textarea" name="deliveryNote" rows="3" maxlength="200" placeholder="例：1–2 公里免費送；3 公里以上用 7-11 店到店，常溫運費 60 元">${esc(v.deliveryNote)}</textarea></label>
          </div>
        </fieldset>
        <fieldset class="form-block" data-for-mode="行事曆"${v.mode === '行事曆' ? '' : ' hidden'}><legend>這次賣的商品</legend>
          ${products.length ? `<div class="shop-item-list">${products.map((p) => { const s = setting(p.id); return `
            <div class="shop-item-set${s ? ' is-on' : ''}" data-item="${esc(p.id)}">
              <label class="check"><input type="checkbox" data-item-on${s ? ' checked' : ''}> <strong>${esc(p.name)}</strong><small>${money(p.price)}${p.unit ? '／' + esc(p.unit) : ''}</small></label>
              <div class="shop-three"${s ? '' : ' hidden'}>
                <label class="check shop-featured"><input type="checkbox" data-featured${s && s.featured ? ' checked' : ''}> 🔥 強力推薦（排最前面，官網用它的照片當封面）</label>
                <label><span>這次價格</span><input class="input" data-k="price" inputmode="numeric" value="${esc(s && s.price !== '' ? s.price : '')}" placeholder="${esc(p.price)}"></label>
                <label><span>限量</span><input class="input" data-k="limit" inputmode="numeric" value="${esc(s && s.limit !== 'stock' ? s.limit : '')}"${!s || s.limit === 'stock' ? ' disabled placeholder="照庫存"' : ''}></label>
                <label><span>每人最多</span><input class="input" data-k="perPerson" inputmode="numeric" value="${esc(s ? s.perPerson : '')}"></label>
                <label class="check shop-stock-limit"><input type="checkbox" data-stock-limit${!s || s.limit === 'stock' ? ' checked' : ''}> 📦 限量照庫存（目前 ${p.stock !== undefined ? p.stock : '—'}${p.variants ? '：' + p.variants.filter((x) => x.option).map((x) => esc(x.option) + ' ' + x.stock).join('、') : ''}）</label>
                <small class="shop-three-hint">價格空白＝照商品庫的價格。照庫存：能賣的＝庫存－還沒取貨的訂單，每個口味分開算，賣完就顯示已售完；不勾的話限量自己填（空白＝不限）。每人最多空白＝不限。</small>
              </div>
            </div>`; }).join('')}</div>` : '<p class="muted">商品庫是空的，先到「➕ 商品增加」選「🆕 新商品」建商品。</p>'}
        </fieldset>
        <div class="form-error" data-error hidden></div>
        <div class="admin-actions form-save-bar">
          <button type="submit" class="btn btn-primary">${id ? '存檔' : '開團'}</button>
          <a class="btn" href="${id ? '#/admin/shop/g/' + encodeURIComponent(id) : '#/admin/shop'}">返回</a>
        </div>
      </form>`;
    const f = body.querySelector('form');
    const drawCover = () => {
      f.querySelector('[data-cover-box]').innerHTML = cover ? `${thumb(cover, f.elements.name.value || '封面', 'shop-thumb-big')}<button type="button" class="link-btn" data-cover-del>拿掉照片</button>` : '<span class="muted">還沒有照片</span>';
      bindZoom(f.querySelector('[data-cover-box]'));
      const del = f.querySelector('[data-cover-del]');
      if (del) del.addEventListener('click', () => { cover = ''; drawCover(); });
    };
    drawCover();
    f.querySelector('[data-cover]').addEventListener('change', async (ev) => {
      const file = ev.target.files[0];
      ev.target.value = '';
      if (!file) return;
      const box = f.querySelector('[data-error]');
      Busy.show('上傳中⋯');
      try {
        const data = await shrinkImage(file);
        cover = (await Api.admin('adminUploadFile', { mime: 'image/jpeg', name: file.name, data })).id;
        Busy.hide();
        drawCover();
      } catch (e) {
        Busy.hide();
        if (e.code === 'UNAUTHORIZED') { guard(e); return; }
        box.textContent = e.message || '上傳失敗';
        box.hidden = false;
      }
    });
    // 取貨場次：再加一場（自己填）、從行事曆的活動加、刪除
    const picks = f.querySelector('[data-picks]');
    // 刪場次時把訂單移到別場（2026/11/30）：那一場有訂單就先標「要刪掉」，選要移到哪一場
    const pickCount = {};
    if (id && detail) detail.orders.forEach((o) => { if (o.status !== '已取消' && (o.method || '出攤') === '出攤' && o.pickupId) pickCount[o.pickupId] = (pickCount[o.pickupId] || 0) + 1; });
    const rowId = (row) => row.dataset.duty || row.dataset.pid || '';
    const rowLabel = (row) => {
      if (row.dataset.duty) return row.dataset.label || '';
      const dd = row.querySelector('[data-k=pickDate]').value, t = row.querySelector('[data-k=pickTime]').value, l = row.querySelector('[data-k=pickLoc]').value.trim();
      return dd ? Fmt.shortDate(dd) + (t ? ' ' + t : '') + (l ? ' ' + l : '') : '';
    };
    const refreshMoves = () => {
      const live = [...picks.querySelectorAll('[data-pick]:not([data-removed])')].filter((r) => rowId(r) && rowLabel(r));
      picks.querySelectorAll('[data-move]').forEach((sel) => {
        const keep = sel.value;
        sel.innerHTML = live.map((r) => `<option value="${esc(rowId(r))}">➡️ ${esc(rowLabel(r))}</option>`).join('') + '<option value="">之後再說（訂單留著，到「⚠️ 要換場次」改）</option>';
        if (sel.dataset.init && [...sel.options].some((o) => o.value === keep)) sel.value = keep;
        sel.dataset.init = '1';
      });
    };
    f.querySelector('[data-add-pick]').addEventListener('click', () => { picks.insertAdjacentHTML('beforeend', pickRow({ id: newPickId() })); picks.lastElementChild.querySelector('input').focus(); refreshMoves(); });
    const addDuty = f.querySelector('[data-add-duty]');
    if (addDuty) addDuty.addEventListener('change', () => {
      const d = duties.find((x) => x.id === addDuty.value);
      addDuty.value = '';
      if (!d || picks.querySelector(`[data-duty="${CSS.escape(d.id)}"]`)) return;
      picks.insertAdjacentHTML('beforeend', pickRow(Object.assign({}, d, { custom: false })));
      refreshMoves();
    });
    picks.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-del-pick]');
      if (b) {
        const row = b.closest('[data-pick]');
        const n = pickCount[rowId(row)] || 0;
        if (!n) { row.remove(); refreshMoves(); return; }
        row.dataset.removed = '1';
        row.classList.add('is-removed');
        row.insertAdjacentHTML('beforeend', `<div class="shop-pick-move" data-move-box><p>🗑️ 要刪掉 <b>${esc(rowLabel(row))}</b>，這場有 <b>${n}</b> 張訂單，要移到：</p>
          <select class="input" data-move aria-label="訂單要移到哪一場"></select>
          <button type="button" class="btn btn-small" data-undo-pick>復原（不刪了）</button></div>`);
        refreshMoves();
      }
      const u = ev.target.closest('[data-undo-pick]');
      if (u) { const row = u.closest('[data-pick]'); delete row.dataset.removed; row.classList.remove('is-removed'); row.querySelector('[data-move-box]').remove(); refreshMoves(); }
    });
    picks.addEventListener('change', (ev) => { if (!ev.target.matches('[data-move]')) refreshMoves(); });
    // 領貨方式：勾了才出現那一區；自取地點可以再加
    f.querySelectorAll('input[name=method]').forEach((c) => c.addEventListener('change', () => { f.querySelector(`[data-method-box="${c.value}"]`).hidden = !c.checked; }));
    f.querySelector('[data-add-spot]').addEventListener('click', () => { f.querySelector('[data-spots]').insertAdjacentHTML('beforeend', spotRow({ name: '', address: '', note: '' })); });
    f.querySelector('[data-spots]').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-del-spot]');
      if (b) b.closest('[data-spot]').remove();
      const add = ev.target.closest('[data-add-date]');
      if (add) { const box = add.closest('[data-spot]').querySelector('[data-dates]'); box.insertAdjacentHTML('beforeend', spotDateInput('')); box.lastElementChild.querySelector('input').focus(); }
      const del = ev.target.closest('[data-del-date]');
      if (del) del.closest('.shop-spot-date').remove();
    });
    // 限量照庫存：勾了就不用填限量
    f.querySelectorAll('[data-stock-limit]').forEach((c) => c.addEventListener('change', () => {
      const lim = c.closest('[data-item]').querySelector('[data-k=limit]');
      lim.disabled = c.checked;
      lim.placeholder = c.checked ? '照庫存' : '';
      if (c.checked) lim.value = '';
    }));
    f.querySelectorAll('[data-item-on]').forEach((c) => c.addEventListener('change', () => {
      const box = c.closest('[data-item]');
      box.classList.toggle('is-on', c.checked);
      box.querySelector('.shop-three').hidden = !c.checked;
    }));
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const box = f.querySelector('[data-error]');
      const mode = f.elements.mode.value;
      const group = {
        id, mode, link: mode === '賣貨便' ? f.elements.link.value.trim() : '', cover, name: f.elements.name.value, description: f.elements.description.value, deadline: f.elements.deadline.value,
        payInfo: f.elements.payInfo.value, web: true, // 2026/11/4：團購都在植素園happy購（規格 0.6.3）
        bank: { bank: f.elements.bankName.value.trim(), branch: f.elements.bankBranch.value.trim(), account: f.elements.bankAccount.value.trim(), holder: f.elements.bankHolder.value.trim() },
        status: f.querySelector('input[name=status]:checked') ? f.querySelector('input[name=status]:checked').value : '開放',
        moves: [...f.querySelectorAll('[data-pick][data-removed]')].map((x) => ({ from: rowId(x), to: x.querySelector('[data-move]').value })).filter((m) => m.to),
        pickups: [...f.querySelectorAll('[data-pick]:not([data-removed])')].map((x) => x.dataset.duty ? x.dataset.duty : { id: x.dataset.pid || '', date: x.querySelector('[data-k=pickDate]').value, startTime: x.querySelector('[data-k=pickTime]').value, location: x.querySelector('[data-k=pickLoc]').value.trim() })
          .filter((p) => typeof p === 'string' || p.date || p.startTime || p.location), // 整列空白的不算
        methods: [...f.querySelectorAll('input[name=method]:checked')].map((x) => x.value),
        spots: [...f.querySelectorAll('[data-spot]')].map((x) => ({ name: x.querySelector('[data-k=spotName]').value.trim(), address: x.querySelector('[data-k=spotAddress]').value.trim(), note: x.querySelector('[data-k=spotNote]').value.trim(), dates: [...x.querySelectorAll('[data-k=spotDate]')].map((d) => d.value).filter(Boolean) })),
        deliveryNote: f.elements.deliveryNote.value,
        items: [...f.querySelectorAll('[data-item]')].filter((x) => x.querySelector('[data-item-on]').checked).map((x) => ({
          id: x.dataset.item, price: x.querySelector('[data-k=price]').value.trim(), limit: x.querySelector('[data-stock-limit]').checked ? 'stock' : x.querySelector('[data-k=limit]').value.trim(), perPerson: x.querySelector('[data-k=perPerson]').value.trim(), featured: x.querySelector('[data-featured]').checked
        }))
      };
      Busy.show('存檔中⋯');
      try {
        const res = await Api.admin('adminShopSaveGroup', { group });
        Busy.hide();
        AdminPage.clearMemo();
        const remind = res.remindAt ? `截止前一天的提醒會在 ${res.remindAt} 自動推播。` : '';
        flash = res.warnings.length ? AdminPage.notice('error', '已存檔，請注意', res.warnings.join('；') + (remind ? '　' + remind : ''))
          : AdminPage.notice('success', id ? '已存檔' : '開團了 🎉', (id ? '' : '按「📣 推播開團通知」告訴大家吧！') + remind);
        if (res.moved) flash = AdminPage.notice('success', `已把 ${res.moved} 張訂單移到新場次`, '') + flash;
        location.hash = '#/admin/shop/g/' + encodeURIComponent(res.id);
      } catch (e) {
        Busy.hide();
        if (e.code === 'UNAUTHORIZED') { guard(e); return; }
        box.innerHTML = `<strong>${esc(e.message)}</strong>${(e.details || []).map((d) => '<br>' + esc(d.message)).join('')}`;
        box.hidden = false;
        box.scrollIntoView({ block: 'center' });
      }
    });
  }

  // ---------- 一次團購：總覽、備貨清單、取貨名單 ----------

  let flash = '';
  const ORPHAN = '__orphan'; // 取貨名單的「⚠️ 要換場次」分頁（2026/11/30）
  const ALL = '__all'; // 取貨名單的「📋 全部」分頁（2026/11/30）

  function showGroup(body, guard, id) {
    AdminPage.swr('shop:' + id, () => Api.admin('adminShopGroup', { id }, true), (data, stale) => renderGroup(body, guard, data, stale), body);
  }

  /** 訂單在哪一區（備貨清單的 key）：出攤＝場次ID（沒有場次＝''）、自取＝spot:地點、配送＝delivery */
  const bucketOf = (g, o) => o.method === '自取' ? 'spot:' + o.spot + (o.spotDate ? '|' + o.spotDate : '') : o.method === '配送' ? 'delivery' : g.pickups.length ? o.pickupId : '';
  const bucketLabel = (g, p) => p.label || (p.pickup ? pickupText(p.pickup) : g.methods.length > 1 ? '🌿 出攤取貨' : '全部訂單');
  /** 訂單的領貨方式、電話、地址（只有後台看得到） */
  const orderWhere = (o) => [
    o.method === '自取' ? `🏠 自取：${esc(o.spot)}${o.spotDate ? ' ' + esc(Fmt.shortDate(o.spotDate)) : ''}` : o.method === '配送' ? `🚚 配送：${esc(o.address || '（沒填地址）')}${o.deliveryTime ? '（' + esc(o.deliveryTime) + '）' : ''}` : '',
    o.phone ? `<a class="btn btn-small tel-btn" href="tel:${esc(o.phone)}">📞 ${esc(o.phone)}</a>` : ''
  ].filter(Boolean).join(' ');

  function prepText(d) {
    return [`🛒 ${d.group.name}　備貨清單`].concat(d.prep.map((p) => [
      '', `📦 ${bucketLabel(d.group, p)}（${p.orders} 張訂單，${money(p.total)}）`
    ].concat(p.items.length ? p.items.map((it) => `・${it.name}${it.price !== undefined && it.price !== null ? ' ' + money(it.price) : ''} × ${it.qty}${it.unit ? ' ' + it.unit : ''}`) : ['・還沒有人訂']).join('\n'))).join('\n');
  }

  function pickText(d, key) {
    const list = d.orders.filter((o) => o.status !== '已取消' && bucketOf(d.group, o) === key);
    const p = d.prep.find((x) => x.key === key);
    return [`✅ ${d.group.name}　${d.prep.length > 1 || d.group.pickups.length ? '取貨名單' : '訂單名單'}`, p ? bucketLabel(d.group, p) : '', ''].concat(list.map((o, i) =>
      `${i + 1}. ${o.name}：${itemsText(o.items)}｜${money(o.total)}｜${o.pay === '轉帳' ? '轉帳' + (o.last5 ? '（' + o.last5 + '）' : '') : o.pay === 'LINE Pay' ? 'LINE Pay' : '現場付'}${o.paid ? '・已付' : ''}${o.method === '配送' ? '｜' + (o.address || '') + (o.deliveryTime ? '（' + o.deliveryTime + '）' : '') : ''}${o.method !== '出攤' && o.phone ? '｜' + o.phone : ''}`)).join('\n');
  }

  /** 🖨️ 出貨單（2026/12/13）：A4 直式一頁 2 欄×3 列＝6 張；品項多的佔 2 格或 3 格（整欄），照順序左右輪流排 */
  const SLIP_ROWS = 9; // 1 格放得下幾行（品項、優惠；長地址、備註各算 1 行）
  const slipRows = (o) => o.items.length + (o.discounts || []).length + (o.note ? 1 : 0) + (o.method === '配送' ? 1 : 0);
  const slipUnits = (o) => slipRows(o) <= SLIP_ROWS ? 1 : slipRows(o) <= SLIP_ROWS * 2 + 5 ? 2 : 3;
  function slipPages(orders) {
    const pages = [];
    orders.forEach((o) => {
      const u = slipUnits(o);
      let col = null; // 前面的頁還有空格就補進去（不浪費紙）；同一頁左右輪流放（一樣高放左邊）
      pages.some((page) => (col = page.filter((c) => c.used + u <= 3).sort((a, b) => a.used - b.used)[0]));
      if (!col) { const page = [{ used: 0, list: [] }, { used: 0, list: [] }]; pages.push(page); col = page[0]; }
      col.used += u; col.list.push({ o, u });
    });
    return pages;
  }
  function slipHtml(g, o) {
    const pk = g.pickups.find((x) => x.id === o.pickupId);
    const where = o.method === '自取' ? `🏠 自取：${esc(o.spot)}${o.spotDate ? ' ' + esc(Fmt.shortDate(o.spotDate)) : ''}`
      : o.method === '配送' ? `🚚 配送：${esc(o.address || '（沒填地址）')}${o.deliveryTime ? '（' + esc(o.deliveryTime) + '）' : ''}`
      : pk ? `🌿 出攤取貨：${esc(pickupText(pk))}` : '🌿 出攤取貨';
    const pay = o.pay === '轉帳' ? '轉帳' + (o.last5 ? '（末五碼 ' + esc(o.last5) + '）' : '') : o.pay === 'LINE Pay' ? 'LINE Pay' : o.method === '配送' ? '貨到付現' : '取貨付現';
    const n = (v) => Number(v || 0).toLocaleString('zh-TW');
    const qty = o.items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
    return `<div class="slip-head"><span class="slip-shop">${esc((window.SITE.shopWeb && window.SITE.shopWeb.name) || '團購')}・出貨單</span><span class="slip-no">${esc(String(o.createdAt || '').slice(0, 10).replace(/-/g, '/'))}　#${esc(String(o.id).slice(-6))}</span></div>
      <div class="slip-who"><strong>${esc(o.name)}</strong>${o.phone ? `<span>${esc(o.phone)}</span>` : ''}</div>
      <p class="slip-where">${where}</p>
      <table class="slip-items"><thead><tr><th>品名</th><th>單價</th><th>數量</th><th>小計</th></tr></thead><tbody>
        ${o.items.map((it) => `<tr><td>${it.gift ? '🎁 ' : ''}${esc(it.name)}</td><td>${it.gift ? '送的' : n(it.price)}</td><td>${it.qty}</td><td>${it.gift ? 0 : n(it.price * it.qty)}</td></tr>`).join('')}
        ${(o.discounts || []).filter((x) => x.discount).map((x) => `<tr class="slip-disc"><td colspan="3">${x.code ? '🎟️ ' + esc(x.code) + ' ' : '🏷️ '}${esc(x.name)}</td><td>－${n(x.discount)}</td></tr>`).join('')}
      </tbody></table>
      <div class="slip-total"><span>共 ${qty} 件・${pay}・<b>${o.paid ? '已付款' : '未付款'}</b></span><strong>合計 ${n(o.total)} 元</strong></div>
      ${o.note ? `<p class="slip-note">備註：${esc(o.note)}</p>` : ''}
      <div class="slip-foot"><span>${esc(g.name)}</span><span>□ 已備貨　□ 已取貨</span></div>`;
  }
  function printSlips(g, orders) {
    const old = document.querySelector('.slip-sheet');
    if (old) old.remove();
    const sheet = document.createElement('div');
    sheet.className = 'slip-sheet';
    sheet.innerHTML = slipPages(orders).map((page) => `<div class="slip-page">${page.map((c) => `<div class="slip-col">${c.list.map((x) => `<div class="slip slip-u${x.u}">${slipHtml(g, x.o)}</div>`).join('')}</div>`).join('')}</div>`).join('');
    const style = document.createElement('style');
    style.textContent = '@page { size: A4 portrait; margin: 6mm; }';
    document.body.appendChild(sheet);
    document.head.appendChild(style);
    document.body.classList.add('print-slips');
    const done = () => { document.body.classList.remove('print-slips'); sheet.remove(); style.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 50);
  }

  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); const t = btn.textContent; btn.textContent = '已複製 ✓'; setTimeout(() => { btn.textContent = t; }, 1500); } catch (e) { window.prompt('請複製下面的文字', text); }
  }

  function renderGroup(body, guard, d, stale) {
    const g = d.group;
    const edit = canEdit();
    const orphan = d.orders.filter((o) => o.status !== '已取消' && (o.method || '出攤') === '出攤' && o.pickupId && !g.pickups.some((p) => p.id === o.pickupId));
    const tabs = d.prep.length > 1 || orphan.length > 0;
    if (!(state.pickup === ORPHAN && orphan.length) && !(state.pickup === ALL && tabs) && !d.prep.some((p) => p.key === state.pickup)) state.pickup = d.prep[0] ? d.prep[0].key : '';
    const pickWhere = (o) => { // 📋 全部：出攤的寫在哪一場
      if (o.method === '自取' || o.method === '配送') return '';
      const p = g.pickups.find((x) => x.id === o.pickupId);
      return p ? `🌿 出攤：${esc(Fmt.shortDate(p.date))}${p.startTime ? ' ' + esc(p.startTime) : ''}${p.location ? ' ' + esc(p.location) : ''}` : o.pickupId ? '⚠️ 取貨場次已經拿掉了' : '🌿 出攤取貨';
    };
    const s = d.summary;
    const q = state.q.trim();
    const list = (state.pickup === ALL || q ? d.orders : state.pickup === ORPHAN ? orphan : d.orders.filter((o) => bucketOf(g, o) === state.pickup)).filter((o) => !q || o.name.indexOf(q) !== -1)
      .sort((a, b) => (a.status === '已取消') - (b.status === '已取消') || (a.picked - b.picked) || (a.name < b.name ? -1 : 1));
    body.innerHTML = `
      ${AdminPage.staleNote(stale)}
      ${flash}
      <a class="btn back-btn" href="#/admin/shop">‹ 回團購</a>
      <h2 class="shop-title">${esc(g.name)}<span class="badge ${g.status === '結束' ? 'badge-full' : g.closed ? 'badge-notice' : 'badge-ok'}">${g.status === '結束' ? '已結束' : g.closed ? '已截止' : '開放中'}</span></h2>
      <p class="muted">截止 ${esc(g.deadline)}${g.description ? '<br>' + esc(g.description) : ''}</p>
      ${g.web && !g.link && window.SITE.shopWeb ? (() => { const u = window.SITE.shopWeb.url + '#/shop/' + encodeURIComponent(g.id); return `<div class="shop-web-card">
        <p class="shop-web-title">🌐 也在「${esc(window.SITE.shopWeb.name)}」賣</p>
        <p class="shop-web-hint">外面的客人用這個連結下單（填名字＋手機），貼到 LINE、IG 都可以</p>
        <div class="shop-web-actions"><button type="button" class="btn btn-primary btn-small" data-copy-web="${esc(u)}">📋 複製連結</button><a class="btn btn-small" href="${esc(u)}" target="_blank" rel="noopener">打開網頁 ↗</a></div>
      </div>`; })() : ''}
      ${edit ? `<div class="admin-actions">
        <a class="btn" href="#/admin/shop/edit/${encodeURIComponent(g.id)}">✏️ 修改團購</a>
        <a class="btn" href="#/admin/shop/new?from=${encodeURIComponent(g.id)}">另存成新團購</a>
        ${g.link ? '' : '<button type="button" class="btn" data-admin-order>＋ 幫人下單</button>'}
        <button type="button" class="btn" data-gift>💝 關心道親</button>
        ${g.status !== '結束' && !g.closed ? '<button type="button" class="btn" data-push-open>📣 推播開團通知</button>' : ''}
        ${s.orders ? '' : '<button type="button" class="btn btn-quiet-danger" data-delete>刪除這次團購</button>'}
      </div>` : ''}
      ${g.cover ? `<div class="shop-cover-row">${thumb(g.cover, g.name, 'shop-thumb-big')}</div>` : ''}
      ${g.link ? `
      <section class="stats-section">
        <h3 class="admin-sub">🛒 在賣貨便下單</h3>
        <p class="muted">訂單、付款、取貨都在賣貨便看（賣貨便的賣家後台）；這裡不收訂單。</p>
        <p class="shop-link-text">${esc(g.link)}</p>
        <a class="btn" href="${esc(g.link)}" target="_blank" rel="noopener">打開賣場 ↗</a>
      </section>` : `
      <div class="stat-cards shop-stats">
        <div class="stat-card"><span class="stat-label">訂單</span><span class="stat-num">${s.orders}</span><span class="stat-hint">已確認 ${s.confirmed || 0}・已取貨 ${s.picked} 張</span></div>
        <div class="stat-card"><span class="stat-label">總金額</span><span class="stat-num">${Number(s.total).toLocaleString('zh-TW')}</span><span class="stat-hint">已付 ${money(s.paid)}<br>未付 ${money(s.unpaid)}</span></div>
        <div class="stat-card shop-profit"><span class="stat-label">毛利</span><span class="stat-num">${Number(s.profit).toLocaleString('zh-TW')}</span><span class="stat-hint">成本 ${money(s.cost)}${s.total ? `・毛利率 ${Math.round(s.profit / s.total * 100)}%` : ''}${s.costMissing && s.costMissing.length ? `<br>⚠️ 沒填成本：${esc(s.costMissing.join('、'))}` : ''}</span></div>
      </div>
      <ul class="shop-sold">${g.items.map((it) => `<li>${thumb(it.photo, it.name, 'shop-thumb-sm')}<span class="shop-sold-name">${it.featured ? '🔥 ' : ''}${esc(it.name)}</span><strong class="shop-sold-num">${it.sold}${it.unit ? ' ' + esc(it.unit) : ''}</strong>${it.stockMode ? `<small class="shop-sold-note">${it.left ? `可賣 ${it.left}` : '已售完'}（照庫存${it.options ? '：' + it.options.options.map((o) => esc(o.name) + ' ' + o.left).join('、') : ''}）</small>` : it.limit !== null ? `<small class="shop-sold-note">${it.left ? `剩 ${it.left}` : '已售完'}／限量 ${it.limit}</small>` : ''}</li>`).join('')}</ul>

      ${(() => {
        // 💰 對帳（2026/10/28）：轉帳、填了末五碼、還沒付款的訂單
        const todo = d.orders.filter((o) => o.status !== '已取消' && o.pay === '轉帳' && o.last5 && !o.paid);
        const wait = d.orders.filter((o) => o.status !== '已取消' && o.pay === '轉帳' && !o.last5 && !o.paid).length;
        return `<section class="stats-section shop-recon">
        <h3 class="admin-sub">💰 對帳<span class="h2-sub">${todo.length ? '有 ' + todo.length + ' 張等你對' : '目前沒有要對的'}${wait ? '・還有 ' + wait + ' 張轉帳沒通知' : ''}</span></h3>
        ${todo.length ? `<ul class="shop-recon-list">${todo.map((o) => `<li class="shop-recon-item">
          <div class="shop-recon-main"><strong>${o.web ? '🌐 ' : ''}${esc(o.name)}</strong><span class="shop-recon-amt">${money(o.total)}</span></div>
          <p>匯款日期 <b>${esc(o.transferDate ? Fmt.shortDate(o.transferDate) : '—')}</b>・末五碼 <b class="shop-recon-l5">${esc(o.last5)}</b></p>
          ${edit ? `<div class="shop-recon-acts"><button type="button" class="btn btn-small btn-primary" data-recon-ok="${esc(o.id)}">✅ 對帳 OK</button><button type="button" class="btn btn-small btn-quiet-danger" data-recon-bad="${esc(o.id)}">↩️ 對不到</button></div>` : ''}
        </li>`).join('')}</ul>
        <p class="hint">對帳 OK＝已付款＋訂單已確認（記帳自動記銷貨收入），買的人看到「出貨中」；對不到＝清掉末五碼請他再確認。有開手機提醒的人會收到通知。</p>` : ''}
      </section>`;
      })()}

      <section class="stats-section">
        <h3 class="admin-sub">📦 備貨清單<span class="h2-sub">${d.prep.length > 1 ? '每一場（每個地方）要準備幾份' : '要準備幾份'}</span></h3>
        ${d.prep.map((p) => `<div class="shop-prep">
          <p class="shop-prep-head"><strong>${esc(bucketLabel(g, p))}</strong><span>${p.orders} 張・${money(p.total)}</span></p>
          ${p.items.length ? `<ul class="shop-order-items">${p.items.map((it) => `<li><span>${esc(it.name)}</span><span class="shop-order-price">${it.price !== undefined && it.price !== null ? money(it.price) + ' ' : ''}<strong>×${it.qty}${it.unit ? ' ' + esc(it.unit) : ''}</strong></span></li>`).join('')}</ul>` : '<p class="muted">還沒有人訂</p>'}
        </div>`).join('')}
        <button type="button" class="btn btn-small" data-copy-prep>📋 複製備貨清單</button>
      </section>

      <section class="stats-section">
        <h3 class="admin-sub">✅ ${d.prep.length > 1 || g.pickups.length ? '取貨名單' : '訂單名單'}</h3>
        ${tabs ? `<div class="seg shop-pickup-seg"><label class="seg-item"><input type="radio" name="pk" value="${ALL}"${state.pickup === ALL ? ' checked' : ''}><span>📋 全部（${d.orders.filter((o) => o.status !== '已取消').length}）</span></label>${d.prep.map((p) => `<label class="seg-item"><input type="radio" name="pk" value="${esc(p.key)}"${p.key === state.pickup ? ' checked' : ''}><span>${esc(p.pickup ? Fmt.shortDate(p.pickup.date) : p.label ? p.label.replace(/^\S+ /, '') : '出攤')}</span></label>`).join('')}${orphan.length ? `<label class="seg-item seg-warn"><input type="radio" name="pk" value="${ORPHAN}"${state.pickup === ORPHAN ? ' checked' : ''}><span>⚠️ 要換場次（${orphan.length}）</span></label>` : ''}</div>` : ''}
        ${state.pickup === ORPHAN ? '<p class="hint">這些訂單選的取貨場次已經拿掉了，按「改單」幫他們換場次（或改自取、配送）。</p>' : state.pickup === ALL ? '<p class="muted">這次團購的全部訂單（取消的排最後）</p>' : d.prep.length ? `<p class="muted">${esc(bucketLabel(g, d.prep.find((p) => p.key === state.pickup) || d.prep[0]))}</p>` : ''}
        ${list.some((o) => o.status !== '已取消') ? `<div class="slip-bar"><button type="button" class="btn btn-small btn-primary" data-print-slips>🖨️ 印出貨單</button>${list.some((o) => o.status !== '已取消' && o.picked) ? '<label class="check"><input type="checkbox" data-slip-picked> 已取貨的也印</label>' : ''}<span class="hint" data-slip-n></span></div>` : ''}
        <input class="input" type="search" data-q placeholder="🔍 找名字（全部場次一起找）" value="${esc(state.q)}">${q ? `<p class="hint">在全部場次裡找「${esc(q)}」，清掉搜尋就回到這一場</p>` : ''}
        ${list.length ? `<ul class="shop-orders">${list.map((o) => `
          <li class="shop-order${o.status === '已取消' ? ' is-cancelled' : o.picked ? ' is-picked' : ''}">
            <div class="shop-order-head"><strong>${o.web ? '<span title="團購網頁的客人">🌐 </span>' : ''}${esc(o.name)}</strong><span>${money(o.total)}</span></div>
            <ul class="shop-order-items">${o.items.map((it) => `<li><span>${it.gift ? "🎁 " : ""}${esc(it.name)}</span><span class="shop-order-price">${it.gift ? "送的" : money(it.price)} ×${it.qty}</span></li>`).join("")}</ul>
            ${(state.pickup === ALL || q) && pickWhere(o) ? `<p class="shop-order-where">${pickWhere(o)}</p>` : ''}
            ${orderWhere(o) ? `<p class="shop-order-where">${orderWhere(o)}</p>` : ''}
            ${(o.discounts || []).length ? `<p class="shop-order-promo">${o.discounts.map((x) => x.code ? `🎟️ ${esc(x.code)}・${esc(x.name)}${x.discount ? ' －' + money(x.discount) : ''}` : `🏷️ ${esc(x.name)} －${money(x.discount)}`).join('、')}</p>` : ''}
            <p class="muted">${o.pay === '轉帳' ? `轉帳${o.last5 ? '・' + (o.transferDate ? esc(Fmt.shortDate(o.transferDate)) + ' ' : '') + '末五碼 ' + esc(o.last5) : '・還沒填末五碼'}` : o.pay === 'LINE Pay' ? '💚 LINE Pay' : o.method === '配送' ? '貨到付現' : '取貨付現'}${o.note ? '・' + esc(o.note) : ''}${o.status === '已取消' ? '・已取消' : ''}</p>
            ${o.status === '已取消' ? (edit ? `<button type="button" class="btn btn-small" data-restore="${esc(o.id)}">恢復這張訂單</button>` : '') : `
            <div class="shop-order-actions">
              <label class="check"><input type="checkbox" data-confirmed="${esc(o.id)}"${o.confirmed ? ' checked' : ''}${edit ? '' : ' disabled'}> 訂單已確認</label>
              <label class="check"><input type="checkbox" data-picked="${esc(o.id)}"${o.picked ? ' checked' : ''}${edit ? '' : ' disabled'}> 已取貨</label>
              <label class="check"><input type="checkbox" data-paid="${esc(o.id)}"${o.paid ? ' checked' : ''}${edit ? '' : ' disabled'}> 已付款</label>
              ${edit ? `<button type="button" class="btn btn-small" data-edit-order="${esc(o.id)}">改單</button><button type="button" class="btn btn-small" data-note="${esc(o.id)}">備註</button><button type="button" class="btn btn-small btn-quiet-danger" data-cancel="${esc(o.id)}">取消</button>` : ''}
            </div>`}
          </li>`).join('')}</ul>` : (q ? '<p class="panel-empty">全部場次都找不到這個名字</p>' : '<p class="panel-empty">這一場還沒有訂單</p>')}
        ${d.prep.length && state.pickup !== ORPHAN && state.pickup !== ALL ? `<button type="button" class="btn btn-small" data-copy-pick>📋 複製${d.prep.length > 1 || g.pickups.length ? '這一區的取貨名單' : '訂單名單'}</button>` : ''}
        ${orphan.length && state.pickup !== ORPHAN ? `<div class="notice notice-error shop-orphan"><p>有 ${orphan.length} 張訂單的取貨場次已經拿掉了，不在上面任何一場裡。</p><button type="button" class="btn btn-small" data-go-orphan>⚠️ 看要換場次的訂單</button></div>` : ''}
      </section>`}`;
    flash = '';
    bindZoom(body);
    const reload = () => { AdminPage.clearMemo(); showGroup(body, guard, g.id); };
    const set = async (orderId, change, label) => {
      Busy.show(label + '⋯');
      try { await Api.admin('adminShopOrderSet', Object.assign({ orderId }, change)); Busy.hide(); reload(); } catch (e) {
        Busy.hide();
        if (!guard(e)) { flash = AdminPage.notice('error', e.message, (e.details || []).map((x) => x.message).join('；')); reload(); }
      }
    };
    const goOrphan = body.querySelector('[data-go-orphan]');
    if (goOrphan) goOrphan.addEventListener('click', () => { state.pickup = ORPHAN; renderGroup(body, guard, d, false); body.querySelector('.shop-pickup-seg').scrollIntoView({ block: 'start' }); });
    body.querySelectorAll('input[name=pk]').forEach((r) => r.addEventListener('change', () => { state.pickup = r.value; renderGroup(body, guard, d, false); }));
    const qi = body.querySelector('[data-q]');
    // 找名字：中文輸入法選字中不重畫（2026/11/30，重畫會打斷注音）
    const runQ = () => { state.q = qi.value; renderGroup(body, guard, d, false); const n = body.querySelector('[data-q]'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
    let qt = 0;
    if (qi) { qi.addEventListener('input', (ev) => { clearTimeout(qt); if (!ev.isComposing) qt = setTimeout(runQ, 300); }); qi.addEventListener('compositionend', () => { clearTimeout(qt); qt = setTimeout(runQ, 50); }); }
    const cprep = body.querySelector('[data-copy-prep]');
    if (cprep) cprep.addEventListener('click', (ev) => copy(prepText(d), ev.target));
    const ps = body.querySelector('[data-print-slips]');
    if (ps) {
      const pp = body.querySelector('[data-slip-picked]');
      const slipList = () => list.filter((o) => o.status !== '已取消' && (!o.picked || (pp && pp.checked)));
      const pages = () => slipPages(slipList()).length;
      const count = () => { const l = slipList(); body.querySelector('[data-slip-n]').textContent = l.length ? `${l.length} 張・A4 ${pages()} 頁` : '都取貨了，勾「已取貨的也印」才會印'; ps.disabled = !l.length; };
      count();
      if (pp) pp.addEventListener('change', count);
      ps.addEventListener('click', () => printSlips(g, slipList()));
    }
    const cp = body.querySelector('[data-copy-pick]');
    if (cp) cp.addEventListener('click', (ev) => copy(pickText(d, state.pickup), ev.target));
    body.querySelectorAll('[data-picked]').forEach((c) => c.addEventListener('change', () => set(c.dataset.picked, { picked: c.checked }, '存檔中')));
    body.querySelectorAll('[data-confirmed]').forEach((c) => c.addEventListener('change', () => set(c.dataset.confirmed, { confirmed: c.checked }, '存檔中')));
    body.querySelectorAll('[data-paid]').forEach((c) => c.addEventListener('change', () => set(c.dataset.paid, { paid: c.checked }, '存檔中')));
    body.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', () => set(b.dataset.restore, { cancel: false }, '恢復中')));
    const recon = async (orderId, ok) => {
      const o = d.orders.find((x) => x.id === orderId);
      if (!ok && !(await Confirm.open({ title: '對不到這筆轉帳？', rows: [['姓名', o.name], ['金額', money(o.total)], ['末五碼', o.last5]], note: '會清掉末五碼和匯款日期，請他到「我的訂單」再確認一次（有開手機提醒的會收到通知）。', confirmText: '對不到' }))) return;
      Busy.show(ok ? '對帳中⋯' : '存檔中⋯');
      try {
        const res = await Api.admin('adminShopReconcile', { orderId, ok });
        Busy.hide();
        flash = AdminPage.notice('success', ok ? `✅ ${o.name} 對帳 OK` : `↩️ 已請 ${o.name} 再確認`, res.pushed ? '已經推播通知他了' : o.web ? '團購網頁的客人收不到推播，記得聯絡他（手機在 Google 表單「團購訂單」）' : '他沒有開手機提醒，記得跟他說一聲');
        reload();
      } catch (e) {
        Busy.hide();
        if (!guard(e)) { flash = AdminPage.notice('error', e.message, ''); reload(); }
      }
    };
    body.querySelectorAll('[data-recon-ok]').forEach((b) => b.addEventListener('click', () => recon(b.dataset.reconOk, true)));
    body.querySelectorAll('[data-recon-bad]').forEach((b) => b.addEventListener('click', () => recon(b.dataset.reconBad, false)));
    body.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
      const o = d.orders.find((x) => x.id === b.dataset.cancel);
      const ok = await Confirm.open({ title: '取消這張訂單？', rows: [['姓名', o.name], ['品項', itemsText(o.items)], ['金額', money(o.total)]], confirmText: '確定取消', danger: true,
        note: o.pay === '轉帳' && o.last5 ? '這張已經轉帳了，記得退款給他。' : '' });
      if (ok) set(o.id, { cancel: true }, '取消中');
    }));
    body.querySelectorAll('[data-note]').forEach((b) => b.addEventListener('click', () => {
      const o = d.orders.find((x) => x.id === b.dataset.note);
      const v = window.prompt('備註（只有後台看得到，最多 100 字）', o.note || '');
      if (v !== null) set(o.id, { note: v }, '存檔中');
    }));
    body.querySelectorAll('[data-edit-order]').forEach((b) => b.addEventListener('click', () => orderForm(d, d.orders.find((x) => x.id === b.dataset.editOrder), guard, reload)));
    const cw = body.querySelector('[data-copy-web]');
    if (cw) cw.addEventListener('click', async () => { const ok = await Share.copyText(cw.dataset.copyWeb); cw.textContent = ok ? '✅ 已複製' : '複製失敗'; setTimeout(() => { cw.textContent = '📋 複製連結'; }, 2000); });
    const po = body.querySelector('[data-push-open]');
    if (po) po.addEventListener('click', () => pushForm(g, guard, reload));
    const ao = body.querySelector('[data-admin-order]');
    if (ao) ao.addEventListener('click', () => orderForm(d, null, guard, reload));
    const gf = body.querySelector('[data-gift]');
    if (gf) gf.addEventListener('click', () => giftForm(d, guard, reload));
    const del = body.querySelector('[data-delete]');
    if (del) del.addEventListener('click', async () => {
      const ok = await Confirm.open({ title: '刪除這次團購？', rows: [['名稱', g.name]], confirmText: '確定刪除', danger: true });
      if (!ok) return;
      Busy.show('刪除中⋯');
      try { await Api.admin('adminShopDeleteGroup', { id: g.id }); Busy.hide(); AdminPage.clearMemo(); location.hash = '#/admin/shop'; } catch (e) { Busy.hide(); if (!guard(e)) { flash = AdminPage.notice('error', e.message); reload(); } }
    });
  }

  /** 📣 推播開團通知：帶好標題與內容（可以改），現在送或排時間；點通知打開團購頁 */
  function pushForm(g, guard, after) {
    const lines = g.link
      ? [g.description || '', `⏰ ${g.deadline} 截止`, '🛒 在賣貨便下單，7-11 取貨', '點我看看 😊'].filter(Boolean)
      : [g.items.slice(0, 4).map((it) => it.name).join('、') + (g.items.length > 4 ? ` 等 ${g.items.length} 樣` : ''),
        `⏰ ${g.deadline} 截止`, g.pickups.length ? `📦 取貨：${g.pickups.map((p) => Fmt.shortDate(p.date)).join('、')}` : '', '點我看看、下單 😊'].filter(Boolean);
    const m = Modal.open(`
      <form class="modal-form admin-form" novalidate>
        <h2 class="modal-title">📣 推播開團通知</h2>
        <p class="modal-note">送給所有開了「手機提醒」的手機，點通知會打開這次團購。截止前一天晚上 8 點的提醒已經自動排好了。</p>
        <label class="form-row"><span>標題</span><input class="input" name="title" maxlength="60" value="${esc('🛒 團購開跑了：' + g.name)}"></label>
        <label class="form-row"><span>內容</span><textarea class="input textarea" name="body" rows="5" maxlength="300">${esc(lines.join('\n'))}</textarea></label>
        <div class="form-row"><span>什麼時候送</span><div class="seg">${[['now', '現在'], ['later', '排時間']].map(([v, l]) => `<label class="seg-item"><input type="radio" name="when" value="${v}"${v === 'now' ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
        <label class="form-row" data-at hidden><span>推播時間</span><input class="input" type="datetime-local" name="at"></label>
        <div class="form-error" data-error hidden></div>
        <div class="modal-actions">
          <button type="submit" class="btn btn-block btn-primary">送出</button>
          <button type="button" class="btn btn-block" data-close>返回</button>
        </div>
      </form>`);
    const f = m.el.querySelector('form');
    f.querySelectorAll('input[name=when]').forEach((r) => r.addEventListener('change', () => { f.querySelector('[data-at]').hidden = r.value !== 'later' || !r.checked; }));
    m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const box = f.querySelector('[data-error]');
      const now = f.querySelector('input[name=when]:checked').value === 'now';
      Busy.show(now ? '推播中⋯' : '排定中⋯');
      try {
        await Api.admin('adminPushSave', { plan: { shopId: g.id, title: f.elements.title.value, body: f.elements.body.value, now, at: now ? '' : f.elements.at.value } });
        Busy.hide();
        m.close();
        flash = AdminPage.notice('success', now ? '已推播出去了 📣' : '已排定 ⏰', '可以到「📣 推播」分頁看送出的情形');
        after();
      } catch (e) {
        Busy.hide();
        if (e.code === 'UNAUTHORIZED') { m.close(); guard(e); return; }
        box.innerHTML = `<strong>${esc(e.message)}</strong>${(e.details || []).map((x) => '<br>' + esc(x.message)).join('')}`;
        box.hidden = false;
      }
    });
  }

  /** 💝 關心道親（2026/11/4）：和幫人下單一樣列這次團購的商品填數量，存成「商品減少」的贈送（從庫存扣，不算營業額） */
  async function giftForm(d, guard, after) {
    const g = d.group;
    let st;
    Busy.show('載入中⋯');
    try { st = await Api.admin('adminShopStock', {}, true); } catch (e) { Busy.hide(); guard(e); return; }
    Busy.hide();
    const stockOf = (id, option) => { const p = st.products.find((x) => x.id === id); if (!p) return null; if (!option) return p.stock; const v = (p.variants || []).find((x) => x.option === option); return v ? v.stock : 0; };
    const rows = [];
    g.items.forEach((it) => {
      if (it.options) it.options.options.forEach((op) => rows.push({ it, option: op.name, label: `${it.name}（${op.name}）` }));
      else rows.push({ it, option: '', label: it.name });
    });
    const m = Modal.open(`
      <form class="modal-form admin-form" novalidate>
        <h2 class="modal-title">💝 關心道親</h2>
        <p class="modal-note">送出去關心的，從庫存扣掉，記成「商品減少」的<b>贈送</b>（進銷存算在其他減，不算營業額）。</p>
        <label class="form-row"><span>送給誰（選填）</span><input class="input" name="who" maxlength="40" autocomplete="off" placeholder="例：住院的○○"></label>
        <label class="form-row"><span>日期</span><input class="input" type="date" name="date" max="${esc(st.today)}" value="${esc(st.today)}"></label>
        <div class="form-row"><span>數量</span><div class="shop-qty-list">${rows.map((r) => { const s = stockOf(r.it.id, r.option); return `<label class="shop-qty-row">${thumb(r.it.photo, r.it.name, 'shop-thumb-sm')}<span>${esc(r.label)}${s !== null ? `<small>庫存 ${s}</small>` : ''}</span><input class="input" type="number" min="0" max="99" data-qty="${esc(r.it.id)}" data-opt="${esc(r.option)}" value="0"></label>`; }).join('')}</div></div>
        <div class="form-error" data-error hidden></div>
        <div class="modal-actions">
          <button type="submit" class="btn btn-block btn-primary">存檔</button>
          <button type="button" class="btn btn-block" data-close>返回</button>
        </div>
      </form>`);
    const f = m.el.querySelector('form');
    bindZoom(f);
    m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const box = f.querySelector('[data-error]');
      const who = f.elements.who.value.trim();
      const items = [...f.querySelectorAll('[data-qty]')].map((x) => ({ id: x.dataset.qty, option: x.dataset.opt, qty: Number(x.value) || 0 })).filter((x) => x.qty > 0);
      if (!items.length) { box.textContent = '請至少填一樣的數量'; box.hidden = false; return; }
      Busy.show('存檔中⋯');
      try {
        const res = await Api.admin('adminShopStockMove', { type: 'out', rows: items.map((x) => ({ id: x.id, option: x.option, qty: x.qty, method: '贈送', date: f.elements.date.value, note: '關心道親' + (who ? '：' + who : '') })) });
        Busy.hide();
        m.close();
        AdminPage.clearMemo();
        flash = res.warnings.length ? AdminPage.notice('error', '已存檔，請注意', res.warnings.join('；')) : AdminPage.notice('success', '💝 關心道親記好了', `共 ${items.reduce((n, x) => n + x.qty, 0)} 份${who ? '，送給 ' + esc(who) : ''}`);
        after();
      } catch (e) {
        Busy.hide();
        if (e.code === 'UNAUTHORIZED') { m.close(); guard(e); return; }
        box.innerHTML = `<strong>${esc(e.message)}</strong>${(e.details || []).map((x) => '<br>' + esc(x.message)).join('')}`;
        box.hidden = false;
      }
    });
  }

  /** 管理者幫人下單、改單（不受截止限制；限量、每人上限照樣檢查） */
  function orderForm(d, o, guard, after) {
    const g = d.group;
    const qty = (id, option) => { const it = o && o.items.find((x) => !x.gift && x.id === id && (x.option || '') === (option || '')); return it ? it.qty : 0; };
    const qtyAll = (id) => o ? o.items.filter((x) => !x.gift && x.id === id).reduce((n, x) => n + x.qty, 0) : 0; // 送的（優惠碼）不算
    // 有規格的商品：每個選項一行
    const rows = [];
    g.items.forEach((it) => {
      if (it.options) it.options.options.forEach((op) => rows.push({ it, option: op.name, label: `${it.name}（${op.name}）`, price: op.price !== null ? op.price : it.price }));
      else rows.push({ it, option: '', label: it.name, price: it.price });
    });
    const m = Modal.open(`
      <form class="modal-form admin-form" novalidate>
        <h2 class="modal-title">${o ? '改單：' + esc(o.name) : '幫人下單'}</h2>
        ${o ? '' : `<label class="form-row"><span>名字</span><input class="input" name="name" maxlength="20" autocomplete="off"></label>
        <label class="form-row"><span>第一次來的話：怎麼認識的？（名單上有的人不用選）</span><select class="input" name="source"><option value="">（名單上有，不用選）</option>${(window.SITE.sources || []).map((x) => `<option>${esc(x)}</option>`).join('')}</select></label>
        <label class="form-row" data-ref hidden><span>介紹人</span><input class="input" name="referrer" maxlength="20"></label>`}
        ${g.methods.length > 1 || (o && g.methods.indexOf(o.method) === -1) ? `<label class="form-row"><span>領貨方式</span><select class="input" name="method">${[...new Set(g.methods.concat(o ? [o.method] : []))].map((x) => `<option${(o ? o.method : g.methods[0]) === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : ''}
        ${g.spots.length ? `<label class="form-row" data-m="自取"><span>自取地點</span><select class="input" name="spot">${g.spots.map((x) => `<option${o && o.spot === x.name ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <label class="form-row" data-m="自取" data-spot-date><span>自取日期</span><select class="input" name="spotDate"></select></label>` : ''}
        <label class="form-row" data-m="配送"><span>配送地址</span><input class="input" name="address" maxlength="120" value="${esc(o ? o.address || '' : '')}"></label>
        <label class="form-row" data-m="配送"><span>方便的時間（選填）</span><input class="input" name="deliveryTime" maxlength="40" value="${esc(o ? o.deliveryTime || '' : '')}"></label>
        ${o && o.web ? '' : `<label class="form-row"><span>電話（自取、配送要填）</span><input class="input" name="tel" type="tel" inputmode="tel" maxlength="12" value="${esc(o ? o.phone || '' : '')}"></label>`}
        ${g.pickups.length ? `<label class="form-row" data-m="出攤"><span>取貨場次</span><select class="input" name="pickup">${g.pickups.map((p) => `<option value="${esc(p.id)}"${o && o.pickupId === p.id ? ' selected' : ''}>${esc(pickupText(p))}</option>`).join('')}</select></label>` : ''}
        <div class="form-row"><span>數量</span><div class="shop-qty-list">${rows.map((r) => `<label class="shop-qty-row">${thumb(r.it.photo, r.it.name, 'shop-thumb-sm')}<span>${esc(r.label)}<small>${money(r.price)}${r.it.left !== null ? `・剩 ${r.it.left + qtyAll(r.it.id)}` : ''}</small></span><input class="input" type="number" min="0" max="99" data-qty="${esc(r.it.id)}" data-opt="${esc(r.option)}" value="${qty(r.it.id, r.option)}"></label>`).join('')}</div></div>
        <div class="form-row"><span>付款</span><div class="seg">${[['現場', '取貨付現'], ['轉帳', '轉帳'], ['LINE Pay', 'LINE Pay']].map(([v, l]) => `<label class="seg-item"><input type="radio" name="pay" value="${v}"${(o ? o.pay : '現場') === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
        <label class="form-row"><span>轉帳末五碼（選填）</span><input class="input" name="last5" inputmode="numeric" maxlength="5" value="${esc(o ? o.last5 : '')}"></label>
        <label class="form-row"><span>🎟️ 優惠碼（選填；清空＝不用）</span><input class="input coupon-code" name="coupon" maxlength="20" autocapitalize="characters" autocomplete="off" value="${esc(o ? o.coupon || '' : '')}"></label>
        <label class="form-row"><span>備註（只有後台看得到）</span><input class="input" name="note" maxlength="100" value="${esc(o ? o.note : '')}" placeholder="例：電話訂的"></label>
        <div class="form-error" data-error hidden></div>
        <div class="modal-actions">
          <button type="submit" class="btn btn-block btn-primary">${o ? '存檔' : '下單'}</button>
          <button type="button" class="btn btn-block" data-close>返回</button>
        </div>
      </form>`);
    const f = m.el.querySelector('form');
    bindZoom(f);
    if (f.elements.source) f.elements.source.addEventListener('change', () => { f.querySelector('[data-ref]').hidden = f.elements.source.value !== '朋友介紹'; });
    const methodNow = () => (f.elements.method ? f.elements.method.value : o ? o.method : g.methods[0]);
    const showMethod = () => f.querySelectorAll('[data-m]').forEach((x) => { x.hidden = x.dataset.m !== methodNow(); });
    // 自取日期：照選的地點列；原本那張的日期就算拿掉了也留著
    const fillDates = () => {
      if (!f.elements.spotDate) return;
      const sp = g.spots.find((x) => x.name === f.elements.spot.value);
      const ds = sp ? sp.dates.slice() : [];
      if (o && o.spotDate && o.spot === f.elements.spot.value && ds.indexOf(o.spotDate) === -1) ds.unshift(o.spotDate);
      f.elements.spotDate.innerHTML = ds.map((d) => `<option value="${esc(d)}"${o && o.spotDate === d ? ' selected' : ''}>${esc(Fmt.shortDate(d))}</option>`).join('');
      f.querySelector('[data-spot-date]').dataset.m = ds.length ? '自取' : 'none';
      showMethod();
    };
    if (f.elements.method) f.elements.method.addEventListener('change', showMethod);
    if (f.elements.spot) f.elements.spot.addEventListener('change', fillDates);
    showMethod();
    fillDates();
    m.el.querySelector('[data-close]').addEventListener('click', () => m.close());
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const box = f.querySelector('[data-error]');
      Busy.show('存檔中⋯');
      try {
        await Api.admin('adminShopOrder', {
          groupId: g.id, orderId: o ? o.id : '', name: o ? o.name : f.elements.name.value,
          source: f.elements.source ? f.elements.source.value : '', referrer: f.elements.referrer ? f.elements.referrer.value : '',
          method: methodNow(), spot: f.elements.spot ? f.elements.spot.value : '', spotDate: f.elements.spotDate ? f.elements.spotDate.value : '', address: f.elements.address.value, deliveryTime: f.elements.deliveryTime.value, tel: f.elements.tel ? f.elements.tel.value : '',
          pickupId: f.elements.pickup ? f.elements.pickup.value : '', items: [...f.querySelectorAll('[data-qty]')].map((x) => ({ id: x.dataset.qty, option: x.dataset.opt || '', qty: x.value || 0 })),
          pay: f.querySelector('input[name=pay]:checked').value, last5: f.elements.last5.value.trim(), note: f.elements.note.value, coupon: f.elements.coupon.value.trim()
        });
        Busy.hide();
        m.close();
        after();
      } catch (e) {
        Busy.hide();
        if (e.code === 'UNAUTHORIZED') { m.close(); guard(e); return; }
        box.innerHTML = `<strong>${esc(e.message)}</strong>${(e.details || []).map((x) => '<br>' + esc(x.message)).join('')}`;
        box.hidden = false;
      }
    });
  }

  window.ShopAdminPage = { show };
})();
