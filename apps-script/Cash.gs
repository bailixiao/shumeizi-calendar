/**
 * 🧾 現場收銀（規格 0.6 庫存 7d，2026/12/6）：出攤時現場賣東西，一筆一筆記。
 *   - 存成「團購訂單」的一張：團購ID 空白、領貨方式＝現場、來源＝現場收銀、取貨活動ID＝那場（空白＝其他）、
 *     已付款＋已取貨＋已確認都打勾；建立時間＝那場的日期（補記以前的場次也算那天）。
 *   - 價錢＝商品庫售價（規格照規格的）；買多優惠自動算；現場折扣整筆少收（分攤到每一行）。
 *   - 庫存照訂單記售出（stockSyncOrder_）、記帳照訂單記銷貨收入（ledgerSyncOrder_）；取消用 adminShopOrderSet。
 */

var CASH_SOURCE = '現場收銀';
var CASH_SOURCE_QUICK = '現場收銀（只記數量）'; // ⚡ 只記數量（2026/12/6）：點品項按數量就記，照原價、不算優惠
var CASH_METHOD = '現場';
var CASH_PAY = ['現場', 'LINE Pay', '轉帳']; // 現場＝付現

function cashIsOrder_(o) {
  return o['領貨方式'] === CASH_METHOD;
}

var CASH_AHEAD_DAYS = 14; // 還沒到的場次也列（2026/12/6，使用者要先試賣；賣的記在那天）

/** 可以選的場次：前 30 天到之後 14 天的活動，植素園的在前，同類新的在前 */
function cashDuties_(today) {
  var from = addDaysStr_(today, -30);
  var to = addDaysStr_(today, CASH_AHEAD_DAYS);
  return readTableCached_(SHEETS.DUTIES).filter(function (d) { return d['勤務ID'] && d['開始日'] >= from && d['開始日'] <= to; })
    .map(function (d) { return { id: d['勤務ID'], name: d['名稱'], date: d['開始日'], startTime: d['開始時間'] || '', location: d['地點'] || '', category: dutyCategory_(d) }; })
    .sort(function (x, y) { return ((y.category === '植素') - (x.category === '植素')) || (x.date < y.date ? 1 : x.date > y.date ? -1 : 0); });
}

/** 場次：{ id, date, label }；dutyId 空白＝其他（今天） */
function cashWhere_(dutyId, today) {
  if (!dutyId) return { id: '', date: today, label: '其他（不是出攤）' };
  var d = findById_(readTableCached_(SHEETS.DUTIES), '勤務ID', dutyId);
  if (!d) throw new ApiError_('NOT_FOUND', '找不到這場活動');
  if (d['開始日'] > addDaysStr_(today, CASH_AHEAD_DAYS)) throw new ApiError_('VALIDATION', '這場還太遠，' + CASH_AHEAD_DAYS + ' 天內的才能收銀');
  return { id: d['勤務ID'], date: d['開始日'], label: shopMd_(d['開始日']) + ' ' + (d['地點'] ? d['地點'] + ' ' : '') + d['名稱'] };
}

/** 這場收銀的訂單（有效、新的在上面） */
function cashOrdersOf_(orders, where) {
  return orders.filter(function (o) {
    return cashIsOrder_(o) && o['狀態'] !== '已取消' && String(o['取貨活動ID'] || '') === where.id && (where.id || String(o['建立時間']).slice(0, 10) === where.date);
  }).sort(function (a, b) { return a['建立時間'] < b['建立時間'] ? 1 : -1; });
}

/** body = { dutyId? }：場次、商品（售價、剩幾個）、買多優惠、這場賣的 */
function adminShopCash_(body) {
  var today = todayString_();
  var duties = cashDuties_(today);
  var dutyId = body.dutyId === undefined || body.dutyId === null ? null : String(body.dutyId);
  if (dutyId === null) { // 還沒選：預設今天的植素園活動
    var first = duties.filter(function (d) { return d.date === today && d.category === '植素'; })[0];
    return { duties: duties, today: today, suggest: first ? first.id : '' };
  }
  var where = cashWhere_(dutyId, today);
  var avail = shopStockAvail_('');
  var products = readTable_(SHEETS.SHOP_PRODUCTS).filter(function (p) { return p['商品ID'] && p['啟用'] !== '否'; }).map(function (p) {
    var o = shopProductOut_(p);
    var opt = shopOptions_(p, true);
    return {
      id: o.id, code: o.code, barcode: o.barcode, name: o.name, unit: o.unit, photo: o.photo, category: o.category, order: o.order, price: stockVariantPrice_(p, opt ? opt.options[0].name : '').price,
      options: opt ? opt.options.map(function (x) { return { name: x.name, barcode: x.barcode || '', price: stockVariantPrice_(p, x.name).price, left: avail[stockKeyOf_(o.id, x.name)] || 0 }; }) : null,
      left: opt ? null : avail[o.id] || 0
    };
  }).sort(function (a, b) { return String(a.code).localeCompare(String(b.code), 'zh-Hant', { numeric: true }) || a.order - b.order; });
  var sales = cashOrdersOf_(readTable_(SHEETS.SHOP_ORDERS), where).map(function (o) { var out = shopOrderOut_(o, null, false, false); out.quick = o['來源'] === CASH_SOURCE_QUICK; return out; });
  return { duties: duties, today: today, where: where, products: products, promos: promosForItems_(products), sales: sales };
}

/** body = { dutyId, orderId?, name?, items: [{ id, option, qty }], pay, discount?, note? } */
function adminShopCashSave_(body) {
  var errors = [];
  var pay = CASH_PAY.indexOf(body.pay) !== -1 ? body.pay : '';
  if (!pay) errors.push({ message: '請選付款方式' });
  var discount = body.discount === '' || body.discount === undefined || body.discount === null ? 0 : shopInt_(body.discount);
  if (discount === null) errors.push({ message: '現場折扣請填整數' });
  var rawName = cleanText_(body.name || '').slice(0, 20);
  if (rawName && NAME_SEPARATORS_.test(rawName)) errors.push({ message: '一筆填一個名字就好' });
  if (errors.length) throw new ApiError_('VALIDATION', '沒有存檔', errors);
  return withSignupLock_(function () {
    var today = todayString_();
    var where = cashWhere_(String(body.dutyId || ''), today);
    var products = readTable_(SHEETS.SHOP_PRODUCTS);
    var orders = readTable_(SHEETS.SHOP_ORDERS);
    var existing = body.orderId ? findById_(orders, '訂單ID', body.orderId) : null;
    if (body.orderId && (!existing || !cashIsOrder_(existing))) throw new ApiError_('NOT_FOUND', '找不到這筆現場收銀');
    if (existing && existing['狀態'] === '已取消') throw new ApiError_('VALIDATION', '這筆已經取消了');
    var date = existing ? String(existing['建立時間']).slice(0, 10) : where.date;
    ledgerLockCheck_(date, '那一年的現場收銀');
    // 品項：同商品同規格合起來
    var merged = {};
    var keys = [];
    (Array.isArray(body.items) ? body.items : []).forEach(function (it) {
      var q = shopInt_(it && it.qty);
      if (!q) return;
      var k = stockKeyOf_(String(it.id), String(it.option || ''));
      if (!merged[k]) { merged[k] = { id: String(it.id), option: String(it.option || ''), qty: 0 }; keys.push(k); }
      merged[k].qty += q;
    });
    var lines = [];
    keys.forEach(function (k) {
      var it = merged[k];
      var p = findById_(products, '商品ID', it.id);
      if (!p) { errors.push({ message: '有商品找不到了，請重新整理' }); return; }
      var names = stockVariantNames_(p);
      if (names.indexOf(it.option) === -1) { errors.push({ message: '請選「' + p['名稱'] + '」的規格' }); return; }
      if (it.qty > SHOP_MAX_QTY) { errors.push({ message: p['名稱'] + ' 一次最多 ' + SHOP_MAX_QTY + ' 個' }); return; }
      lines.push({ id: it.id, name: p['名稱'] + (it.option ? '（' + it.option + '）' : ''), base: p['名稱'], option: it.option, qty: it.qty, price: stockVariantPrice_(p, it.option).price, unit: p['單位'] || '' });
    });
    if (!lines.length && !errors.length) errors.push({ message: '請至少選一樣商品' });
    if (errors.length) throw new ApiError_('VALIDATION', '沒有存檔', errors);
    var quick = existing ? existing['來源'] === CASH_SOURCE_QUICK : !!body.quick; // ⚡ 只記數量：照原價
    var promo = promoApply_(lines, quick ? [] : activePromos_());
    var total = promo.total;
    if (discount > total) throw new ApiError_('VALIDATION', '沒有存檔', [{ message: '現場折扣不能比要收的錢多' }]);
    if (discount) { // 分攤到每一行（照扣完優惠的金額比例，零頭給金額大的）
      var amounts = lines.map(function (l, i) { return l.qty * l.price - (promo.lineDiscounts[i] || 0); });
      var shares = amounts.map(function (a) { return total ? Math.floor(discount * a / total) : 0; });
      var left = discount - shares.reduce(function (a, b) { return a + b; }, 0);
      amounts.map(function (a, i) { return i; }).sort(function (a, b) { return amounts[b] - amounts[a]; }).forEach(function (i) { if (left > 0 && amounts[i] > shares[i]) { shares[i]++; left--; } });
      shares.forEach(function (s, i) { promo.lineDiscounts[i] = (promo.lineDiscounts[i] || 0) + s; });
      promo.discounts.push({ id: 'cash', name: '現場折扣', discount: discount });
      total -= discount;
    }
    lines.forEach(function (l, i) { if (promo.lineDiscounts[i]) l.discount = promo.lineDiscounts[i]; });
    // 庫存不夠：照樣賣，提醒
    var avail = shopStockAvail_(existing ? existing['訂單ID'] : '');
    var warnings = [];
    lines.forEach(function (l) { var a = avail[stockKeyOf_(l.id, l.option)] || 0; if (l.qty > a) warnings.push(l.name + ' 庫存只有 ' + a + '，賣了會變 ' + (a - l.qty)); });
    var who = rawName ? shopName_(rawName, '') : { name: '現場客人' };
    var now = nowString_();
    var values = {
      '姓名': who.name, '品項': JSON.stringify(lines), '金額': String(total), '優惠': promo.discounts.length ? JSON.stringify(promo.discounts) : '',
      '付款方式': pay, '備註': cleanText_(body.note || '').slice(0, 100), '更新時間': now
    };
    var summary = who.name + '｜' + where.label + '｜' + lines.map(function (l) { return l.name + '×' + l.qty; }).join('、') + '｜' + total + ' 元' +
      (promo.discounts.length ? '（優惠 -' + promo.discounts.reduce(function (n, d) { return n + d.discount; }, 0) + '）' : '') + '｜' + (pay === '現場' ? '付現' : pay);
    var row;
    if (existing) {
      if (existing['付款方式'] !== pay) ledgerUpsertAuto_('O:' + existing['訂單ID'] + ':paid', null); // 付現↔LINE Pay、轉帳：帳戶要換，先拿掉再記
      var before = rowSnapshot_(SHEETS.SHOP_ORDERS, existing);
      updateRow_(SHEETS.SHOP_ORDERS, existing, values);
      row = existing;
      writeDutyLog_('現場收銀', '改：' + summary + adminTag_(), before);
    } else {
      row = Object.assign({
        '訂單ID': newId_('O'), '團購ID': '', '取貨活動ID': where.id, '取貨日期': where.date, '末五碼': '', '已付款': '是', '已取貨': '是', '已確認': '是',
        '狀態': '有效', '建立時間': where.date + now.slice(10), '來源': quick ? CASH_SOURCE_QUICK : CASH_SOURCE, '手機': '', '領貨方式': CASH_METHOD
      }, values);
      appendRows_(SHEETS.SHOP_ORDERS, [row]);
      writeDutyLog_('現場收銀', summary + adminTag_());
    }
    stockSyncOrder_(row);
    ledgerSyncOrder_(row);
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_ORDERS);
    var out = shopOrderOut_(row, null, false, false);
    out.quick = quick;
    return { order: out, warnings: warnings, updated: !!existing };
  });
}

// ---------- 📷 掃條碼（2026/12/8） ----------
// 條碼：沒有規格的記在商品「條碼」欄，有規格的記在「規格」JSON 每個選項的 barcode。
// 自己印的貼紙＝編號（有規格＝編號-第幾個規格），前端比對，不用存。

/** 條碼整理：空白回 ''；不合格回 null */
function barcodeClean_(v) {
  var s = String(v === undefined || v === null ? '' : v).replace(/\s+/g, '');
  if (!s) return '';
  return /^[0-9A-Za-z.\-]{4,30}$/.test(s) ? s : null;
}

/** 這個條碼是誰的（商品名稱＋規格）；except＝{ id, option } 那一個不算（option 為 null＝整個商品都不算） */
function barcodeOwner_(rows, code, exceptId, exceptOption) {
  var hit = '';
  rows.some(function (r) {
    if (!r['商品ID']) return false;
    var opt = shopOptions_(r, true);
    if (opt) {
      return opt.options.some(function (o) {
        if (r['商品ID'] === exceptId && (exceptOption === null || exceptOption === o.name)) return false;
        if (o.barcode === code) { hit = r['名稱'] + '（' + o.name + '）'; return true; }
        return false;
      });
    }
    if (r['商品ID'] === exceptId) return false;
    if (String(r['條碼'] || '') === code) { hit = r['名稱']; return true; }
    return false;
  });
  return hit;
}

/** body = { id, option, barcode }：在收銀頁把掃到的條碼記給商品（有規格的記給那個規格） */
function adminShopBarcodeSet_(body) {
  var code = barcodeClean_(body.barcode);
  if (!code) throw new ApiError_('VALIDATION', '條碼只能英文、數字（4～30 字）');
  return withSignupLock_(function () {
    var rows = readTable_(SHEETS.SHOP_PRODUCTS);
    var p = findById_(rows, '商品ID', String(body.id || ''));
    if (!p) throw new ApiError_('NOT_FOUND', '找不到這個商品');
    var option = String(body.option || '');
    var owner = barcodeOwner_(rows, code, p['商品ID'], option);
    if (owner) throw new ApiError_('VALIDATION', '這個條碼已經是「' + owner + '」的了');
    var v = shopJson_(p['規格'], null);
    var hasOpts = v && Array.isArray(v.options) && v.options.length;
    if (hasOpts) {
      var o = v.options.filter(function (x) { return String(x.name) === option; })[0];
      if (!o) throw new ApiError_('VALIDATION', '請選規格');
      o.barcode = code;
      updateRow_(SHEETS.SHOP_PRODUCTS, p, { '規格': JSON.stringify(v), '更新時間': nowString_() });
    } else {
      if (option) throw new ApiError_('VALIDATION', '這個商品沒有規格');
      updateRow_(SHEETS.SHOP_PRODUCTS, p, { '條碼': code, '更新時間': nowString_() });
    }
    writeDutyLog_('團購商品', '條碼｜' + p['名稱'] + (option ? '（' + option + '）' : '') + '＝' + code + adminTag_());
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_PRODUCTS);
    return { id: p['商品ID'], option: option, barcode: code };
  });
}
