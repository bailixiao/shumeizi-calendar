/**
 * 團購（書槑子，規格 0.6）：商品庫、開團、下單、我的團購、後台的備貨清單與取貨名單。
 *   - 大家：getShop（開放中的團購）、shopOrder（下單／改單）、shopMyOrders、shopCancel、shopSetLast5。
 *   - 後台：adminShop、adminShopGroup（讀）；adminShopSaveProduct、adminShopSaveGroup、adminShopDeleteGroup、
 *     adminShopOrder（幫人下單、改單，不受截止限制）、adminShopOrderSet（已取貨、已付款、備註、取消）。
 *   - 同一個人（名字完全相同，別名換成主要名字）同一次團購只有一張有效訂單，再下單＝修改那一張。
 *   - 限量＝所有有效訂單加總；取消的份數會還回去。
 *   - 轉帳帳號等付款說明存在「團購」分頁，只在下單後與查我的訂單顯示，不寫進程式碼。
 */

var SHOP_PAY = ['現場', '轉帳', 'LINE Pay']; // LINE Pay：2026/11/4（送出後按按鈕去付款，小編再打勾已付款）
var SHOP_MAX_QTY = 99;
var SHOP_GROUP_STATUS = ['開放', '結束'];
var SHOP_METHODS = ['出攤', '自取', '配送']; // 領貨方式（2026/11/3）：植素園出攤領貨、自取、配送

/** 這次團購可以用的領貨方式；以前的團購（空白）＝只有出攤 */
function shopMethods_(g) {
  var list = String(g['領貨方式'] || '').split(',').map(function (s) { return s.trim(); }).filter(function (m) { return SHOP_METHODS.indexOf(m) !== -1; });
  return list.length ? list : ['出攤'];
}

/** 自取地點：[{ name, address, note, dates }]；dates＝可以自取的日期（2026/11/4，空的＝不用選日期） */
function shopSpots_(g) {
  return shopJson_(g['自取地點'], []).filter(function (s) { return s && s.name; })
    .map(function (s) { return { name: String(s.name), address: String(s.address || ''), note: String(s.note || ''), dates: shopDates_(s.dates) }; });
}

/** 日期清單：只留 yyyy-MM-dd、去重複、排好 */
function shopDates_(list) {
  return (Array.isArray(list) ? list : []).map(String).filter(function (d, i, arr) { return /^\d{4}-\d{2}-\d{2}$/.test(d) && arr.indexOf(d) === i; }).sort();
}

/** '2026-11-20' → '11/20' */
function shopMd_(d) { return d ? Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)) : ''; }

/** 電話：去掉空白和 - */
function shopPhone_(p) { return String(p || '').replace(/[\s-]/g, ''); }

function shopNowMinute_() {
  return nowString_().slice(0, 16);
}

function shopJson_(text, fallback) {
  try { var v = JSON.parse(text || ''); return v === null || v === undefined ? fallback : v; } catch (e) { return fallback; }
}

function shopInt_(v) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  return /^\d{1,6}$/.test(s) ? Number(s) : null;
}

var SHOP_MAX_PHOTOS = 6; // 一個商品最多幾張照片（照片＋更多照片）
var SHOP_MAX_OPTIONS = 12; // 一組規格最多幾個選項

/** 商品的規格：{ label, options: [{ name, price（null＝商品價格）, cost（withCost 才有，只給後台） }] }，沒有就 null */
function shopOptions_(p, withCost) {
  var v = shopJson_(p['規格'], null);
  if (!v || !Array.isArray(v.options) || !v.options.length) return null;
  var num = function (x) { return x === '' || x === null || x === undefined ? null : Number(x); };
  return {
    label: String(v.label || '規格'),
    options: v.options.map(function (o) { var out = { name: String(o.name), price: num(o.price) }; if (withCost) { out.cost = num(o.cost); if (o.barcode) out.barcode = String(o.barcode); } return out; })
  };
}

/** 商品的所有照片（第一張＝照片） */
function shopPhotos_(p) {
  return [p['照片']].concat(shopJson_(p['更多照片'], [])).filter(Boolean).slice(0, SHOP_MAX_PHOTOS);
}

function shopProductOut_(p) {
  return {
    id: p['商品ID'], name: p['名稱'], price: Number(p['價格']) || 0, unit: p['單位'] || '', description: p['說明'] || '',
    photo: p['照片'] || '', active: p['啟用'] !== '否', order: Number(p['排序']) || 0,
    cost: p['成本'] === '' || p['成本'] === undefined || p['成本'] === null ? null : Number(p['成本']), // 成本（只給後台）
    photos: shopPhotos_(p), options: shopOptions_(p, true), code: p['編號'] || '', category: p['分類'] || '', barcode: p['條碼'] || ''
  };
}

/**
 * 「取貨場次」欄存的東西（2026/11/25 起可以自己加場次，像自取地點一樣）：
 *   舊的：活動ID 逗號分隔（"D-1,D-2"）；新的：JSON [{ id: 活動ID }（行事曆的活動）, { id: 'P-…', date, startTime, location }（自己加的）]
 * 回傳 [{ id, date?, startTime?, location? }]
 */
function shopPickupEntries_(g) {
  var raw = String(g['取貨場次'] || '').trim();
  if (raw.charAt(0) === '[') return shopJson_(raw, []).filter(function (e) { return e && e.id; });
  return raw.split(',').map(function (id) { return id.trim(); }).filter(Boolean).map(function (id) { return { id: id }; });
}

/** 團購的取貨場次：[{ id, name, date, startTime, endTime, location, category, custom? }]，依日期排。行事曆的活動照活動現在的資料；自己加的 custom＝true */
function shopPickups_(g) {
  var duties = readTableCached_(SHEETS.DUTIES);
  return shopPickupEntries_(g)
    .map(function (e) {
      if (e.date) return { id: e.id, name: '取貨', date: e.date, startTime: e.startTime || '', endTime: '', location: e.location || '', category: '', custom: true };
      var d = findById_(duties, '勤務ID', e.id);
      return d ? { id: d['勤務ID'], name: d['名稱'], date: d['開始日'], startTime: d['開始時間'] || '', endTime: d['結束時間'] || '', location: d['地點'] || '', category: dutyCategory_(d) } : null;
    })
    .filter(Boolean)
    .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.startTime || '') < (b.startTime || '') ? -1 : 1; });
}

/** 各商品已訂幾份（有效訂單；exceptId＝不算這張，改單時用） */
function shopSold_(orders, groupId, exceptId) {
  var sold = {};
  orders.forEach(function (o) {
    if (o['團購ID'] !== groupId || o['狀態'] === '已取消' || o['訂單ID'] === exceptId) return;
    shopJson_(o['品項'], []).forEach(function (it) { sold[it.id] = (sold[it.id] || 0) + (Number(it.qty) || 0); });
  });
  return sold;
}

/**
 * 「照庫存」限量用：每個商品＋規格還可以賣幾個。一下單就從庫存扣（Stock.gs stockSyncOrder_），所以＝目前庫存；
 * 以前（取貨才扣）還沒記售出的有效訂單先扣掉（預留）。exceptOrderId：改單時把自己那張加回來。
 */
function shopStockAvail_(exceptOrderId) {
  var records = readTable_(SHEETS.SHOP_STOCK);
  var left = stockLevels_(records, function (r) { return !exceptOrderId || r['訂單ID'] !== exceptOrderId; });
  var recorded = {};
  records.forEach(function (r) { if (r['訂單ID']) recorded[r['訂單ID']] = true; });
  readTable_(SHEETS.SHOP_ORDERS).forEach(function (o) {
    if (o['狀態'] === '已取消' || recorded[o['訂單ID']] || o['訂單ID'] === exceptOrderId) return;
    shopJson_(o['品項'], []).forEach(function (l) { var k = stockKeyOf_(l.id, l.option || ''); left[k] = (left[k] || 0) - (Number(l.qty) || 0); });
  });
  return left;
}

/**
 * 團購給畫面用的樣子。opts.admin：附付款說明。opts.exceptOrderId：照庫存限量時不算這張訂單（改單用）。
 * 商品設定的 limit＝'stock'（照庫存）：stockMode＝true，left＝各規格可賣的加起來，有規格的每個選項另外帶 left。
 * items：[{ id, featured, name, price, unit, description, photo, limit, perPerson, sold, left }]（left＝null 表示不限）
 */
function shopGroupView_(g, products, orders, opts) {
  var sold = shopSold_(orders, g['團購ID']);
  var now = shopNowMinute_();
  var avail = null; // 照庫存的商品才算（讀庫存紀錄、所有訂單）
  var items = shopJson_(g['商品設定'], []).map(function (it) {
    var p = findById_(products, '商品ID', it.id);
    if (!p) return null;
    if (it.limit === 'stock') {
      if (!avail) avail = shopStockAvail_(opts && opts.exceptOrderId);
      var opt = shopOptions_(p);
      var leftOf = function (o) { return Math.max(avail[stockKeyOf_(p['商品ID'], o)] || 0, 0); };
      if (opt) opt.options.forEach(function (o) { o.left = leftOf(o.name); });
      return {
        id: it.id, featured: !!it.featured, name: p['名稱'], price: it.price === '' || it.price === undefined || it.price === null ? Number(p['價格']) || 0 : Number(it.price),
        unit: p['單位'] || '', description: p['說明'] || '', photo: p['照片'] || '', photos: shopPhotos_(p), options: opt,
        limit: null, stockMode: true, perPerson: it.perPerson === '' || it.perPerson === null || it.perPerson === undefined ? null : Number(it.perPerson),
        sold: sold[it.id] || 0, left: opt ? opt.options.reduce(function (n, o) { return n + o.left; }, 0) : leftOf('')
      };
    }
    var limit = it.limit === '' || it.limit === null || it.limit === undefined ? null : Number(it.limit);
    var s = sold[it.id] || 0;
    return {
      id: it.id, featured: !!it.featured, name: p['名稱'], price: it.price === '' || it.price === undefined || it.price === null ? Number(p['價格']) || 0 : Number(it.price),
      unit: p['單位'] || '', description: p['說明'] || '', photo: p['照片'] || '', photos: shopPhotos_(p), options: shopOptions_(p),
      limit: limit, perPerson: it.perPerson === '' || it.perPerson === null || it.perPerson === undefined ? null : Number(it.perPerson),
      sold: s, left: limit === null ? null : Math.max(limit - s, 0)
    };
  }).filter(Boolean);
  // 🔥 強力推薦的排最前面（2026/11/3），其他照原本的順序
  items = items.filter(function (it) { return it.featured; }).concat(items.filter(function (it) { return !it.featured; }));
  var out = {
    id: g['團購ID'], name: g['名稱'], description: g['說明'] || '', deadline: g['截止時間'], status: g['狀態'] || '開放',
    closed: g['狀態'] === '結束' || (g['截止時間'] && now > g['截止時間']),
    pickups: shopPickups_(g), items: items, hasPayInfo: !!(g['付款說明'] || g['匯款帳號']),
    link: g['賣場連結'] || '', cover: g['封面'] || '', // 賣場連結：賣貨便（有填＝到賣貨便下單）；封面：封面照片
    web: g['團購網頁'] === '是', // 也放到團購網頁（植素園happy購）
    methods: shopMethods_(g), spots: shopSpots_(g), deliveryNote: g['配送說明'] || '', // 領貨方式（2026/11/3）
    promos: g['賣場連結'] ? [] : promosForItems_(items) // 買多優惠（Promo.gs）
  };
  if (opts && opts.admin) {
    out.payInfo = g['付款說明'] || '';
    out.bank = shopBankOf_(g);
    // 成本（只給後台）：照商品庫現在的成本
    out.items.forEach(function (it) { var p = findById_(products, '商品ID', it.id); it.cost = p && p['成本'] !== '' && p['成本'] !== undefined ? Number(p['成本']) : null; });
  }
  return out;
}

/** 大家的團購頁：開放中、取貨還沒全部過去的團購（截止了也列出來，標「已截止」） */
function getShop_(p) {
  var web = !!(p && (p.web === '1' || p.web === true));
  var today = todayString_();
  var products = readTableCached_(SHEETS.SHOP_PRODUCTS);
  var orders = readTableCached_(SHEETS.SHOP_ORDERS);
  var groups = readTableCached_(SHEETS.SHOP_GROUPS)
    .filter(function (g) { return g['團購ID'] && g['狀態'] !== '結束'; })
    .map(function (g) { return shopGroupView_(g, products, orders); })
    // 賣貨便：截止了就不列；行事曆下單：還沒截止、或取貨還沒全部過去（2026/11/24：出攤場次都過了但還沒截止的團也要列，可以選自取、配送）
    .filter(function (v) { return v.link ? !v.closed : !v.closed || !v.pickups.length || v.pickups[v.pickups.length - 1].date >= today; })
    .map(function (v) { // 大家看到的出攤場次：過去的不列；全部都過了 pickupsPast＝true（畫面寫「出攤的場次都過了」）
      var live = v.pickups.filter(function (p) { return p.date >= today; });
      if (live.length < v.pickups.length) { v.pickupsPast = !live.length; v.pickups = live; }
      return v;
    })
    .filter(function (v) { return !web || !v.link; }) // 團購網頁：行事曆下單的團都列（2026/11/4 起不用勾，規格 0.6.3）
    .sort(function (a, b) { return a.deadline < b.deadline ? -1 : 1; });
  return { now: shopNowMinute_(), groups: groups };
}

/**
 * 檢查一張訂單（純函式，方便測試）。
 * ctx = { group: shopGroupView_ 的結果, sold: 其他有效訂單已訂的份數 { 商品ID: 份數 }, now: 'yyyy-MM-dd HH:mm', admin: boolean }
 * input = { pickupId, items: [{ id, option?, qty }], pay, last5 }（有規格的商品要選 option；同商品不同規格可以分開，限量、每人上限照商品加總）
 * 回傳 [{ message }]（空陣列＝可以）
 */
function shopValidate_(ctx, input) {
  var g = ctx.group;
  var errors = [];
  if (!g) return [{ message: '找不到這次團購' }];
  if (g.status === '結束') return [{ message: '這次團購已經結束了' }];
  if (g.link) return [{ message: '這次團購請到賣貨便下單' }];
  if (!ctx.admin && g.deadline && ctx.now > g.deadline) return [{ message: '已經過了截止時間（' + g.deadline + '），要改請找小編' }];
  var method = input.method || '出攤';
  if (g.methods && g.methods.indexOf(method) === -1) errors.push({ message: '這次團購不能用「' + method + '」，請重新選領貨方式' });
  else if (method === '出攤' && g.pickups.length && !g.pickups.some(function (p) { return p.id === input.pickupId; })) errors.push({ message: '請選取貨場次' });
  else if (method === '出攤' && !ctx.admin && input.pickupId && input.pickupId !== input.keepPickup && g.pickups.some(function (p) { return p.id === input.pickupId && p.date < String(ctx.now).slice(0, 10); })) {
    errors.push({ message: '這一場已經過了，請選別場或別的領貨方式' }); // 2026/11/24：原本那張的場次照舊可以
  }
  else if (method === '自取' && !(g.spots || []).some(function (s) { return s.name === input.spot; })) errors.push({ message: '請選自取地點' });
  else if (method === '自取') {
    // 這個地點有設日期：要選其中一天；大家不能選已經過去的（原本那張的日期照舊可以）
    var sp = g.spots.filter(function (s) { return s.name === input.spot; })[0];
    if (sp.dates.length && sp.dates.indexOf(input.spotDate) === -1) errors.push({ message: '請選哪一天自取' });
    else if (sp.dates.length && !ctx.admin && input.spotDate < String(ctx.now).slice(0, 10) && input.spotDate !== input.keepDate) errors.push({ message: '這天已經過了，請選別天自取' });
  }
  else if (method === '配送' && String(input.address || '').trim().length < 5) errors.push({ message: '配送請填地址' });
  if (String(input.address || '').length > 120) errors.push({ message: '地址太長（最多 120 字）' });
  var items = Array.isArray(input.items) ? input.items : [];
  var total = 0;
  var seen = {};
  var perItem = {}; // 商品ID → 這張訂單的份數（各規格加總）
  var perOpt = {}; // 商品ID|規格 → 份數（照庫存限量用）
  items.forEach(function (it) {
    var qty = shopInt_(it && it.qty);
    var gi = g.items.filter(function (x) { return x.id === (it && it.id); })[0];
    if (!gi) { errors.push({ message: '有一樣商品這次沒有賣，請重新整理' }); return; }
    if (qty === null || qty > SHOP_MAX_QTY) { errors.push({ message: '「' + gi.name + '」的數量不對' }); return; }
    var option = String((it && it.option) || '');
    if (gi.options) {
      if (!gi.options.options.some(function (o) { return o.name === option; })) { if (qty) errors.push({ message: '「' + gi.name + '」請選' + gi.options.label }); return; }
    } else option = '';
    var key = gi.id + '|' + option;
    if (seen[key]) { errors.push({ message: '「' + gi.name + (option ? '（' + option + '）' : '') + '」重複了' }); return; }
    seen[key] = true;
    if (!qty) return;
    total += qty;
    perItem[gi.id] = (perItem[gi.id] || 0) + qty;
    perOpt[key] = (perOpt[key] || 0) + qty;
  });
  g.items.forEach(function (gi) {
    var qty = perItem[gi.id];
    if (!qty) return;
    var others = (ctx.person && ctx.person[gi.id]) || 0; // 同一個人其他訂單的
    if (gi.perPerson !== null && qty + others > gi.perPerson) errors.push({ message: '「' + gi.name + '」每人最多 ' + gi.perPerson + ' ' + (gi.unit || '份') + (others ? '（你另一張訂單已經有 ' + others + '）' : '') });
    if (gi.stockMode) { // 照庫存：每個規格各自不能超過還能賣的
      (gi.options ? gi.options.options : [{ name: '', left: gi.left }]).forEach(function (o) {
        var q = perOpt[gi.id + '|' + o.name] || 0;
        var label = '「' + gi.name + (o.name ? '（' + o.name + '）' : '') + '」';
        if (q > o.left) errors.push({ message: o.left ? label + '只剩 ' + o.left + ' ' + (gi.unit || '份') : label + '已經賣完了' });
      });
    }
    if (gi.limit !== null) {
      var left = Math.max(gi.limit - ((ctx.sold && ctx.sold[gi.id]) || 0), 0);
      if (qty > left) errors.push({ message: left ? '「' + gi.name + '」只剩 ' + left + ' ' + (gi.unit || '份') : '「' + gi.name + '」已經賣完了' });
    }
  });
  if (!total) errors.push({ message: '請至少選一樣商品' });
  if (SHOP_PAY.indexOf(input.pay) === -1) errors.push({ message: '請選付款方式（付現、轉帳或 LINE Pay）' });
  if (input.last5 && !/^\d{5}$/.test(String(input.last5))) errors.push({ message: '轉帳末五碼要是 5 個數字' });
  return errors;
}

/** 購物車的品項轉成訂單的行（shopOrder_、shopCouponCheck_ 共用）：[{ id, name, base, option, qty, price, unit, photo }] */
function shopBuildLines_(view, items) {
  var lines = [];
  items.forEach(function (it) {
    var qty = shopInt_(it && it.qty);
    if (!qty || (it && it.gift)) return;
    var gi = view.items.filter(function (x) { return x.id === it.id; })[0];
    if (!gi) return;
    var opt = gi.options ? gi.options.options.filter(function (o) { return o.name === String(it.option || ''); })[0] : null;
    if (gi.options && !opt) return;
    var price = opt && opt.price !== null ? opt.price : gi.price;
    // name＝顯示用（商品（規格））；base、option 分開記，後台備貨分規格算
    lines.push({ id: gi.id, name: gi.name + (opt ? '（' + opt.name + '）' : ''), base: gi.name, option: opt ? opt.name : '', qty: qty, price: price, unit: gi.unit, photo: gi.photo });
  });
  return lines;
}

/** admin＝後台：多帶電話、地址（2026/11/3 使用者決定；公開的 API 一律不帶） */
function shopOrderOut_(o, group, withPay, admin) {
  var out = {
    id: o['訂單ID'], groupId: o['團購ID'], name: o['姓名'], pickupId: o['取貨活動ID'], pickupDate: o['取貨日期'],
    items: shopJson_(o['品項'], []), total: Number(o['金額']) || 0, discounts: shopJson_(o['優惠'], []), coupon: o['優惠碼'] || '', pay: o['付款方式'], last5: o['末五碼'] || '',
    paid: o['已付款'] === '是', picked: o['已取貨'] === '是', confirmed: o['已確認'] === '是', status: o['狀態'] || '有效', note: o['備註'] || '',
    transferDate: o['匯款日期'] || '', web: o['來源'] === '團購網頁', // 團購網頁的客人
    method: o['領貨方式'] || '出攤', spot: o['自取地點'] || '', spotDate: o['自取日期'] || '', deliveryTime: o['方便時間'] || '', // 領貨方式（2026/11/3）、自取日期（2026/11/4）
    createdAt: o['建立時間'], updatedAt: o['更新時間']
  };
  if (admin) { out.phone = String(o['手機'] || ''); out.address = o['地址'] || ''; }
  if (group) {
    out.groupName = group['名稱'];
    var sp = shopSpots_(group).filter(function (s) { return s.name === o['自取地點']; })[0];
    if (sp) out.spotInfo = sp;
    out.deadline = group['截止時間'];
    out.closed = group['狀態'] === '結束' || (group['截止時間'] && shopNowMinute_() > group['截止時間']);
    var pk = shopPickups_(group).filter(function (p) { return p.id === o['取貨活動ID']; })[0];
    if (pk) out.pickup = pk;
    if (withPay && o['付款方式'] === '轉帳') { out.payInfo = group['付款說明'] || ''; out.bank = shopBankOf_(group); }
  }
  return out;
}

/** 團購的匯款帳號（分欄）：{ bank, branch, account, holder }；都沒填＝null */
function shopBankOf_(g) {
  var b = { bank: g['匯款銀行'] || '', branch: g['匯款分行'] || '', account: g['匯款帳號'] || '', holder: g['匯款戶名'] || '' };
  return b.bank || b.account ? b : null;
}

/**
 * 下單的人（2026/11/2）：帶 phone＝團購網頁的客人（名字＋手機，不對應成員別名）；沒帶＝行事曆的人（名字＋別名）。
 * 回傳 { name, temple, phone, web }
 */
function shopWho_(body) {
  // 登入的會員（2026/11/4，規格 0.6.3）：用會員ID 認人；名字、手機＝這次的收件人（沒帶＝會員資料的）
  var mid = shopMemberId_(body);
  if (mid) {
    var m = shopRequireMember_(body);
    var mp = shopPhone_(body.phone !== undefined && body.phone !== null && body.phone !== '' ? body.phone : m['手機']);
    if (!/^09\d{8}$/.test(mp)) throw new ApiError_('VALIDATION', '手機號碼不對', [{ message: '手機請填 09 開頭的 10 個數字' }]);
    return { name: normalizeName_(body.name || m['姓名']), temple: '', phone: mp, web: true, member: mid };
  }
  if (body.phone === undefined || body.phone === null || body.phone === '') { var w = shopName_(body.name, body.temple); w.phone = ''; w.web = false; return w; }
  var phone = String(body.phone).replace(/[\s-]/g, '');
  if (!/^09\d{8}$/.test(phone)) throw new ApiError_('VALIDATION', '手機號碼不對', [{ message: '手機請填 09 開頭的 10 個數字' }]);
  return { name: normalizeName_(body.name), temple: '', phone: phone, web: true };
}

/** 這張訂單是不是這個人的：團購網頁的看名字＋手機；行事曆的看名字（兩邊分開） */
function shopIsMine_(o, who) {
  if (who.member) return o['會員ID'] === who.member;
  if ((o['來源'] === '團購網頁') !== who.web) return false;
  if (who.web && String(o['手機'] || '') !== who.phone) return false;
  return normalizeName_(o['姓名']) === who.name;
}

/** 名字＋別名對應成主要名字（同報名） */
function shopName_(name, temple) {
  var e = withMemberIdentity_([{ name: name, temple: temple || '' }])[0];
  return { name: normalizeName_(e.name), temple: e.temple || '' };
}

/**
 * body = { groupId, name, temple?, pickupId, items: [{ id, option?, qty }], pay, last5?, source?, referrer?, sourceNote?, mode? }
 * mode＝'add'（購物車結帳）：這個人在這次團購已經有訂單，就把這次的東西加進去（同商品同規格數量相加）；沒有就新增。
 * 沒有 mode＝整張換成這次的內容（改單）。
 * 管理者（opts.admin）另外可帶 orderId（改指定那張）、note；不受截止時間限制。
 */
function shopOrder_(body, opts) {
  var admin = !!(opts && opts.admin);
  var who = admin ? shopName_(body.name, body.temple) : shopWho_(body);
  if (admin) { who.phone = ''; who.web = false; }
  if (!who.name) throw new ApiError_('VALIDATION', '訂單沒有送出，請看下面的說明', [{ message: '請填名字' }]);
  if (NAME_SEPARATORS_.test(who.name)) throw new ApiError_('VALIDATION', '訂單沒有送出，請看下面的說明', [{ message: '一張訂單填一個名字就好' }]);
  var linked = findById_(readTableCached_(SHEETS.SHOP_GROUPS), '團購ID', body.groupId);
  if (linked && linked['賣場連結']) throw new ApiError_('VALIDATION', '訂單沒有送出，請看下面的說明', [{ message: '這次團購請到賣貨便下單' }]);
  // 管理者改單（2026/11/4）：不用再選怎麼認識的；改的是團購網頁的訂單就不加進成員名單
  var editing = admin && body.orderId ? findById_(readTable_(SHEETS.SHOP_ORDERS), '訂單ID', body.orderId) : null;
  var webOrder = !!(editing && editing['來源'] === '團購網頁');
  var sources = who.web || editing ? {} : newcomerSources_([{ name: who.name, source: body.source, referrer: body.referrer, sourceNote: body.sourceNote, birthday: body.birthday }], '訂單沒有送出，請看下面的說明');
  return withSignupLock_(function () {
    var groups = readTable_(SHEETS.SHOP_GROUPS);
    var g = findById_(groups, '團購ID', body.groupId);
    if (!g) throw new ApiError_('NOT_FOUND', '找不到這次團購，可能已經刪除了');
    var products = readTable_(SHEETS.SHOP_PRODUCTS);
    var orders = readTable_(SHEETS.SHOP_ORDERS);
    // 這個人在這次團購的有效訂單（2026/10/13 起可以不只一張：付款方式不同就分開）
    var picked = admin && body.orderId ? findById_(orders, '訂單ID', body.orderId) : null;
    // 後台改團購網頁的單：還是那位客人（名字不對應成員別名）
    if (picked && picked['來源'] === '團購網頁') who = { name: normalizeName_(body.name || picked['姓名']), temple: '', phone: String(picked['手機'] || ''), web: true, member: picked['會員ID'] || '' };
    var mine = orders.filter(function (o) { return o['團購ID'] === g['團購ID'] && o['狀態'] !== '已取消' && shopIsMine_(o, who); });
    var existing;
    if (admin && body.orderId) existing = picked;
    else if (body.orderId) { // 我的訂單改數量：指定哪一張
      existing = mine.filter(function (o) { return o['訂單ID'] === body.orderId; })[0];
      if (!existing) throw new ApiError_('NOT_FOUND', '找不到這張訂單（名字要和下單時一樣）');
    } else if (body.mode === 'add') { // 購物車結帳：加進付款方式、領貨方式都一樣、還沒取貨的那張；沒有就另外開一張
      // 自取還要地點、日期一樣（2026/11/4）
      existing = mine.filter(function (o) { return o['付款方式'] === body.pay && (o['領貨方式'] || '出攤') === (body.method || '出攤') && (body.method !== '自取' || (o['自取地點'] === body.spot && (o['自取日期'] || '') === (body.spotDate || ''))) && o['已取貨'] !== '是' && o['已確認'] !== '是'; })[0] || null;
    } else existing = mine[0] || null;
    if (existing && existing['狀態'] === '已取消') existing = null;
    if (existing && existing['已取貨'] === '是' && !admin) throw new ApiError_('FORBIDDEN', '這張訂單已經取貨了，要改請找小編');
    if (existing && existing['已確認'] === '是' && !admin) throw new ApiError_('FORBIDDEN', '這張訂單小編已經確認了，要改請找小編');
    if (existing) ledgerLockCheck_(existing['建立時間'], '那一年的團購訂單');
    var view = shopGroupView_(g, products, orders, { exceptOrderId: existing ? existing['訂單ID'] : '' });
    var items = (Array.isArray(body.items) ? body.items : []).filter(function (it) { return !(it && it.gift); }); // 送的（優惠碼）不是買的
    if (body.mode === 'add' && existing) {
      // 加進原本那張：原本的品項＋這次的（同商品同規格相加）
      var merged = {};
      var order = [];
      shopJson_(existing['品項'], []).filter(function (l) { return !l.gift; }).concat(items).forEach(function (it) {
        if (it.gift) return;
        var key = it.id + '|' + (it.option || '');
        if (!merged[key]) { merged[key] = { id: it.id, option: it.option || '', qty: 0 }; order.push(key); }
        merged[key].qty += Number(shopInt_(it.qty)) || 0;
      });
      items = order.map(function (k) { return merged[k]; });
    }
    // 領貨方式（2026/11/3）：沒帶的（舊畫面、後台改單）照原本那張，新單照這團的第一種
    var method = body.method || (existing ? existing['領貨方式'] || '出攤' : view.methods.indexOf('出攤') !== -1 ? '出攤' : view.methods[0]);
    var address = method !== '配送' ? '' : body.address !== undefined ? cleanText_(body.address) : existing ? existing['地址'] || '' : '';
    var input = { method: method, spot: method === '自取' ? String(body.spot || (existing ? existing['自取地點'] : '') || '') : '', address: address,
      spotDate: method === '自取' ? String((body.spotDate !== undefined && body.spotDate !== null ? body.spotDate : existing ? existing['自取日期'] : '') || '') : '', keepDate: existing ? String(existing['自取日期'] || '') : '', keepPickup: existing ? String(existing['取貨活動ID'] || '') : '',
      pickupId: method !== '出攤' ? '' : body.pickupId || (existing && body.mode === 'add' && !body.pickupId ? existing['取貨活動ID'] : ''), items: items, pay: body.pay, last5: body.last5 ? String(body.last5).trim() : '' };
    // 電話：團購網頁＝手機（身分）；行事曆的人選自取、配送一定要填（tel）
    var tel = who.web ? who.phone : shopPhone_(body.tel) || (existing ? shopPhone_(existing['手機']) : ''); // 改數量沒帶電話＝照原本那張
    if (!who.web && tel && !/^09\d{8}$/.test(tel)) throw new ApiError_('VALIDATION', '訂單沒有送出，請看下面的說明', [{ message: '電話請填 09 開頭的 10 個數字' }]);
    if (!admin && !tel && method !== '出攤') throw new ApiError_('VALIDATION', '訂單沒有送出，請看下面的說明', [{ message: '自取、配送請填電話，小編才聯絡得到你' }]);
    var person = {}; // 這個人其他有效訂單已經訂的（每人最多要加起來算）
    mine.forEach(function (o) { if (existing && o['訂單ID'] === existing['訂單ID']) return; shopJson_(o['品項'], []).forEach(function (l) { if (!l.gift) person[l.id] = (person[l.id] || 0) + (Number(l.qty) || 0); }); });
    var errors = shopValidate_({ group: view, sold: shopSold_(orders, g['團購ID'], existing ? existing['訂單ID'] : ''), now: shopNowMinute_(), admin: admin, person: person }, input);
    if (errors.length) throw new ApiError_('VALIDATION', '訂單沒有送出，請看下面的說明', errors);

    var lines = shopBuildLines_(view, input.items);
    var total = 0;
    // 買多優惠：伺服器重算，分攤到每一行（進銷存的售出金額要扣掉）
    var promo = promoApply_(lines, view.promos);
    lines.forEach(function (l, i) { if (promo.lineDiscounts[i]) l.discount = promo.lineDiscounts[i]; });
    total = promo.total;
    // 優惠碼（規格 0.6.5）：這次有打＝用這次的；沒打＝留原本那張的（不再查期間、次數）；後台帶空字串＝拿掉
    var oldCode = existing ? couponCode_(existing['優惠碼']) : '';
    var wantCode = body.coupon !== undefined && body.coupon !== null && (admin || body.coupon !== '') ? couponCode_(body.coupon) : oldCode;
    var cp = couponOnOrder_(lines, { code: wantCode, keep: !!wantCode && wantCode === oldCode, groupId: g['團購ID'], orders: orders, who: who, exceptOrderId: existing ? existing['訂單ID'] : '', products: products });
    if (cp.error) throw new ApiError_('VALIDATION', '訂單沒有送出，請看下面的說明', [{ message: cp.error }]);
    if (cp.discount) { total -= cp.discount.discount; promo.discounts.push(cp.discount); }
    var pickup = view.pickups.filter(function (p) { return p.id === input.pickupId; })[0];
    var now = nowString_();
    var values = {
      // 沒有設取貨場次的團購（2026/10/10）：取貨活動、日期空白
      '姓名': who.name, '取貨活動ID': pickup ? pickup.id : '', '取貨日期': pickup ? pickup.date : '', '品項': JSON.stringify(lines), '金額': String(total), '優惠': promo.discounts.length ? JSON.stringify(promo.discounts) : '', '優惠碼': cp.code,
      '付款方式': input.pay, '末五碼': input.pay === '轉帳' ? (input.last5 || (existing ? existing['末五碼'] : '') || '') : '', '更新時間': now,
      '自取日期': input.spot && view.spots.some(function (s) { return s.name === input.spot && s.dates.length; }) ? input.spotDate : '',
      '領貨方式': method, '自取地點': input.spot, '地址': address, '方便時間': method === '配送' ? cleanText_(body.deliveryTime !== undefined ? body.deliveryTime : existing ? existing['方便時間'] : '').slice(0, 40) : ''
    };
    if (tel) values['手機'] = tel;
    if (who.member) values['會員ID'] = who.member;
    if (admin && body.note !== undefined) values['備註'] = cleanText_(body.note).slice(0, 100);
    var summary = who.name + '｜' + g['名稱'] + '｜' + lines.map(function (l) { return (l.gift ? '🎁' : '') + l.name + '×' + l.qty; }).join('、') + '｜' + total + ' 元' + (cp.code ? '（🎟️ ' + cp.code + '）' : '') + (promo.discounts.length ? '（優惠 -' + (promo.discounts.reduce(function (n, d) { return n + d.discount; }, 0)) + '）' : '') + '｜' + (pickup ? pickup.date + ' ' + pickup.name + '｜' : method === '自取' ? '自取 ' + input.spot + (input.spotDate ? ' ' + input.spotDate : '') + '｜' : method === '配送' ? '配送｜' : '') + input.pay;
    var row;
    if (existing) {
      var before = rowSnapshot_(SHEETS.SHOP_ORDERS, existing);
      updateRow_(SHEETS.SHOP_ORDERS, existing, values);
      row = existing;
      ledgerSyncOrder_(row); // 已付款的改了金額，記帳跟著改
      writeDutyLog_('團購改單', summary + (admin ? adminTag_() : ''), before);
    } else {
      row = Object.assign({ '訂單ID': newId_('O'), '團購ID': g['團購ID'], '已付款': '', '已取貨': '', '狀態': '有效', '備註': '', '建立時間': now,
        '來源': who.web ? '團購網頁' : '', '手機': tel || '' }, values);
      appendRows_(SHEETS.SHOP_ORDERS, [row]);
      writeDutyLog_('團購下單', (who.web ? '🌐 ' : '') + summary + (admin ? adminTag_() : ''));
    }
    stockMigrateOrders_(); // 以前的訂單先補記（只做一次）
    stockSyncOrder_(row); // 一下單就從庫存扣（改單照新的內容重記）
    if (!who.web && !webOrder) addPendingMembers_([{ '姓名': who.name, '佛堂': who.temple, '日期': pickup ? pickup.date : todayString_(), '身分': '' }], '團購：' + g['名稱'], sources); // 團購網頁的客人不加進成員
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_ORDERS);
    return { order: shopOrderOut_(row, g, true, admin), updated: !!existing, merged: !!existing && body.mode === 'add' };
  });
}

/**
 * body = { name, all? }：這個人還沒取貨的訂單（今天以後取貨的），附團購名稱、截止、取貨場次、付款說明。
 * all＝true（我的訂單頁）：最近 90 天下的單都列（含已取貨），不含已取消。
 */
function shopMyOrders_(body) {
  var who = shopWho_(body);
  if (!who.member && who.name.length < 2) throw new ApiError_('BAD_REQUEST', '請輸入完整的名字');
  var today = todayString_();
  var groups = readTableCached_(SHEETS.SHOP_GROUPS);
  var since = addDaysStr_(today, -90);
  var orders = readTable_(SHEETS.SHOP_ORDERS).filter(function (o) {
    if (!shopIsMine_(o, who) || o['狀態'] === '已取消') return false;
    if (o['領貨方式'] === '現場') return false; // 🧾 現場收銀不列在我的訂單
    if (body.all) return who.member || String(o['建立時間'] || '').slice(0, 10) >= since; // 會員：全部的訂單
    if (o['已取貨'] === '是') return false;
    if (o['取貨日期']) return o['取貨日期'] >= today;
    var g = findById_(groups, '團購ID', o['團購ID']); // 沒有取貨場次：團購還沒結束就列出來
    return !!g && g['狀態'] !== '結束';
  });
  return {
    name: who.name,
    orders: orders.map(function (o) { return shopOrderOut_(o, findById_(groups, '團購ID', o['團購ID']), true); })
      .sort(body.all ? function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; } : function (a, b) { return a.pickupDate < b.pickupDate ? -1 : 1; })
  };
}

/** 大家自己動自己的訂單：要帶名字（和訂單上的一樣），截止前才能取消 */
function shopOwnOrder_(orders, body) {
  var o = findById_(orders, '訂單ID', body.orderId);
  if (!o || o['狀態'] === '已取消') throw new ApiError_('NOT_FOUND', '找不到這張訂單，可能已經取消了，請重新整理');
  var who = shopWho_(body);
  if (!shopIsMine_(o, who)) throw new ApiError_('FORBIDDEN', who.member ? '這不是你的訂單' : o['來源'] === '團購網頁' ? '名字或手機和訂單上的不一樣' : '名字和訂單上的不一樣');
  if (o['已取貨'] === '是') throw new ApiError_('FORBIDDEN', '這張訂單已經取貨了');
  return o;
}

/** body = { orderId, name } */
function shopCancel_(body) {
  return withSignupLock_(function () {
    var o = shopOwnOrder_(readTable_(SHEETS.SHOP_ORDERS), body);
    if (o['已確認'] === '是') throw new ApiError_('FORBIDDEN', '這張訂單小編已經確認了，要取消請找小編');
    ledgerLockCheck_(o['建立時間'], '那一年的團購訂單');
    var g = findById_(readTable_(SHEETS.SHOP_GROUPS), '團購ID', o['團購ID']);
    if (g && g['截止時間'] && shopNowMinute_() > g['截止時間']) throw new ApiError_('FORBIDDEN', '已經過了截止時間，要取消請找小編');
    var before = rowSnapshot_(SHEETS.SHOP_ORDERS, o);
    updateRow_(SHEETS.SHOP_ORDERS, o, { '狀態': '已取消', '更新時間': nowString_() });
    ledgerSyncOrder_(o);
    stockSyncOrder_(o); // 庫存還回去
    writeDutyLog_('團購取消', o['姓名'] + '｜' + (g ? g['名稱'] : o['團購ID']) + '｜' + o['金額'] + ' 元' + (o['付款方式'] === '轉帳' && o['末五碼'] ? '｜已轉帳（末五碼 ' + o['末五碼'] + '），要退款' : ''), before);
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_ORDERS);
    return { cancelled: true, paidByTransfer: o['付款方式'] === '轉帳' && !!o['末五碼'] };
  });
}

/** body = { orderId, name, last5, date? }：轉帳後通知小編（末五碼＋匯款日期，日期空白＝今天；截止後也可以，取貨前都行） */
function shopSetLast5_(body) {
  var last5 = String(body.last5 || '').trim();
  if (!/^\d{5}$/.test(last5)) throw new ApiError_('VALIDATION', '轉帳末五碼要是 5 個數字');
  var today = todayString_();
  var date = String(body.date || '').trim() || today;
  if (!isDateString_(date) || date > today) throw new ApiError_('VALIDATION', '匯款日期不對（不能是以後的日子）');
  return withSignupLock_(function () {
    var o = shopOwnOrder_(readTable_(SHEETS.SHOP_ORDERS), body);
    if (o['已付款'] === '是') throw new ApiError_('FORBIDDEN', '小編已經對好帳了，不用再填');
    updateRow_(SHEETS.SHOP_ORDERS, o, { '付款方式': '轉帳', '末五碼': last5, '匯款日期': date, '更新時間': nowString_() });
    writeDutyLog_('團購補末五碼', o['姓名'] + '｜' + date + '｜末五碼 ' + last5);
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_ORDERS);
    return { last5: last5, date: date };
  });
}

/**
 * 後台對帳（2026/10/28）：body = { orderId, ok }
 *   ok＝true：對帳 OK → 已付款＋訂單已確認（記帳自動記銷貨收入），買的人狀態變「出貨中」，推播「付款確認了」；
 *   ok＝false：對不到 → 清掉末五碼、匯款日期，推播請他再確認。
 * 推播送給手機提醒「我是誰」是這個人的手機。
 */
function adminShopReconcile_(body) {
  var ok = body.ok === true || body.ok === 'true';
  return withSignupLock_(function () {
    var o = findById_(readTable_(SHEETS.SHOP_ORDERS), '訂單ID', body.orderId);
    if (!o) throw new ApiError_('NOT_FOUND', '找不到這張訂單');
    if (o['狀態'] === '已取消') throw new ApiError_('FORBIDDEN', '這張訂單已經取消了');
    var g = findById_(readTable_(SHEETS.SHOP_GROUPS), '團購ID', o['團購ID']);
    var gname = g ? g['名稱'] : '團購';
    var now = nowString_();
    var before = rowSnapshot_(SHEETS.SHOP_ORDERS, o);
    if (ok) {
      ledgerLockCheck_(o['建立時間'], '那一年的團購訂單');
      updateRow_(SHEETS.SHOP_ORDERS, o, { '已付款': '是', '已確認': '是', '更新時間': now });
      ledgerSyncOrder_(o);
    } else {
      updateRow_(SHEETS.SHOP_ORDERS, o, { '末五碼': '', '匯款日期': '', '更新時間': now });
    }
    writeDutyLog_('團購對帳', o['姓名'] + '｜' + (ok ? '對帳 OK' : '對不到（清掉末五碼）') + '｜' + o['金額'] + ' 元' + adminTag_(), before);
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_ORDERS);
    var pk = g ? shopPickups_(g).filter(function (p) { return p.id === o['取貨活動ID']; })[0] : null;
    var pushed = o['來源'] === '團購網頁' ? 0 : shopPushToName_(o['姓名'],
      ok ? '💰 付款確認了' : '🏦 轉帳末五碼對不到',
      ok ? '「' + gname + '」' + o['金額'] + ' 元收到了，謝謝！' + (pk ? Number(pk.date.slice(5, 7)) + '/' + Number(pk.date.slice(8, 10)) + ' 取貨見 😊' : '')
         : '「' + gname + '」的轉帳小編對不到，請到「我的訂單」再確認一次匯款日期和末五碼 🙏');
    return { order: shopOrderOut_(o, null, false, true), pushed: pushed };
  });
}

/** 推播給手機提醒「我是誰」是這個人的手機；回傳送了幾支 */
function shopPushToName_(name, title, text) {
  var who = normalizeName_(name);
  var targets = readTable_(SHEETS.PUSH).filter(function (r) { return r['啟用'] !== '否' && r['名字'] && normalizeName_(r['名字']) === who && r['端點']; });
  pushMessageTo_(targets, title, text, '#/shop/orders');
  return targets.length;
}

// ---------- 後台 ----------

/** 商品庫、所有團購（新的在前，附訂單數與金額）、可以當取貨場次的活動（今天起 180 天） */
function adminShop_() {
  var levels = stockLevels_(readTable_(SHEETS.SHOP_STOCK)); // 目前庫存（開團的「限量照庫存」顯示用）
  var products = readTable_(SHEETS.SHOP_PRODUCTS).map(function (p) {
    var o = shopProductOut_(p);
    o.stock = stockProductTotal_(levels, o.id);
    o.variants = o.options ? o.options.options.map(function (x) { return { option: x.name, stock: levels[stockKeyOf_(o.id, x.name)] || 0 }; }) : null;
    return o;
  }).sort(function (a, b) { return a.order - b.order || (a.name < b.name ? -1 : 1); });
  var orders = readTable_(SHEETS.SHOP_ORDERS);
  var groups = readTable_(SHEETS.SHOP_GROUPS).map(function (g) {
    var mine = orders.filter(function (o) { return o['團購ID'] === g['團購ID'] && o['狀態'] !== '已取消'; });
    return {
      id: g['團購ID'], name: g['名稱'], deadline: g['截止時間'], status: g['狀態'] || '開放', createdAt: g['建立時間'],
      closed: g['狀態'] === '結束' || (g['截止時間'] && shopNowMinute_() > g['截止時間']),
      orders: mine.length, total: mine.reduce(function (n, o) { return n + (Number(o['金額']) || 0); }, 0), pickups: shopPickups_(g),
      link: g['賣場連結'] || '', cover: g['封面'] || '', web: g['團購網頁'] === '是'
    };
  }).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
  var today = todayString_();
  var until = addDaysStr_(today, 180);
  var duties = readTableCached_(SHEETS.DUTIES)
    .filter(function (d) { return d['勤務ID'] && d['開始日'] >= today && d['開始日'] <= until; })
    .map(function (d) { return { id: d['勤務ID'], name: d['名稱'], date: d['開始日'], startTime: d['開始時間'] || '', location: d['地點'] || '', category: dutyCategory_(d), nature: d['性質'] }; })
    .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  // ledgerUrl：植素園記帳 Google 試算表（LedgerSheet.gs，同步時建立）
  // 開新團預設帶入最近一次填過的匯款帳號
  var lastBank = null;
  readTable_(SHEETS.SHOP_GROUPS).forEach(function (g) { var b = shopBankOf_(g); if (b && (!lastBank || String(g['建立時間']) >= lastBank.at)) lastBank = Object.assign({ at: String(g['建立時間']) }, b); });
  if (lastBank) delete lastBank.at;
  var lastSpots = []; // 開新團預設帶入最近一次填過的自取地點（2026/11/3）
  var spotsAt = '';
  readTable_(SHEETS.SHOP_GROUPS).forEach(function (g) { var s = shopSpots_(g); if (s.length && String(g['建立時間']) >= spotsAt) { lastSpots = s; spotsAt = String(g['建立時間']); } });
  return { products: products, groups: groups, duties: duties, promos: adminShopPromos_(), lastBank: lastBank, lastSpots: lastSpots, ledgerUrl: PropertiesService.getScriptProperties().getProperty('LEDGER_SHEET_URL') || '',
    ledgerUrls: shopJson_(PropertiesService.getScriptProperties().getProperty('LEDGER_SHEET_URLS'), {}) }; // 每一年的植素園記帳
}

/** 📊 全部訂單（2026/11/30）：所有團購的有效訂單，新的在上面；每月統計在畫面算 */
function adminShopAllOrders_() {
  var gm = {};
  readTable_(SHEETS.SHOP_GROUPS).forEach(function (g) { gm[g['團購ID']] = g; });
  var orders = readTable_(SHEETS.SHOP_ORDERS)
    .filter(function (o) { return o['狀態'] !== '已取消' && (gm[o['團購ID']] || o['領貨方式'] === '現場'); }) // 🧾 現場收銀也算（2026/12/6）
    .map(function (o) {
      var cash = o['領貨方式'] === '現場';
      return {
        id: o['訂單ID'], groupId: o['團購ID'], groupName: cash ? '現場收銀' : gm[o['團購ID']]['名稱'], cash: cash || undefined, dutyId: cash ? o['取貨活動ID'] || '' : undefined, name: o['姓名'], createdAt: String(o['建立時間'] || ''),
        total: Number(o['金額']) || 0, paid: o['已付款'] === '是', picked: o['已取貨'] === '是', confirmed: o['已確認'] === '是', pay: o['付款方式'] || '',
        method: o['領貨方式'] || '出攤', spot: o['自取地點'] || '', spotDate: o['自取日期'] || '', pickupDate: o['取貨日期'] || '', web: o['來源'] === '團購網頁',
        items: shopJson_(o['品項'], []).map(function (it) { return { name: it.name, qty: it.qty, gift: it.gift ? true : undefined }; })
      };
    })
    .sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0; });
  return { orders: orders };
}

/** body = { id }：一次團購的全部（含付款說明、所有訂單、備貨清單、總覽） */
function adminShopGroup_(body) {
  var g = findById_(readTable_(SHEETS.SHOP_GROUPS), '團購ID', body.id);
  if (!g) throw new ApiError_('NOT_FOUND', '找不到這次團購');
  var products = readTable_(SHEETS.SHOP_PRODUCTS);
  var orders = readTable_(SHEETS.SHOP_ORDERS).filter(function (o) { return o['團購ID'] === g['團購ID']; });
  var view = shopGroupView_(g, products, orders, { admin: true });
  view.pickupIds = shopPickupEntries_(g).map(function (e) { return e.id; });
  view.itemSettings = shopJson_(g['商品設定'], []);
  var active = orders.filter(function (o) { return o['狀態'] !== '已取消'; });
  // 備貨清單：每個取貨場次，每項商品幾份
  // 沒有取貨場次的團購：出攤的訂單算一份（pickup＝null）
  // 2026/11/3：自取每個地點一份、配送一份（key＝分區，名單的篩選也用它）
  var isPickup = function (o) { return (o['領貨方式'] || '出攤') === '出攤'; };
  var buckets = (view.pickups.length ? view.pickups : [null]).map(function (p) {
    return { key: p ? p.id : '', pickup: p, label: '', match: function (o) { return isPickup(o) && (!p || o['取貨活動ID'] === p.id); } };
  });
  // 自取：每個地點一區；地點有設日期＝每一天一區（2026/11/4）；訂單的地點、日期已經拿掉的也列
  var spotKeys = [];
  var addSpot = function (n, d) { if (!spotKeys.some(function (x) { return x.n === n && x.d === d; })) spotKeys.push({ n: n, d: d }); };
  view.spots.forEach(function (s) { (s.dates.length ? s.dates : ['']).forEach(function (d) { addSpot(s.name, d); }); });
  active.forEach(function (o) { if (o['領貨方式'] === '自取') addSpot(o['自取地點'], String(o['自取日期'] || '')); });
  spotKeys.forEach(function (x) {
    buckets.push({ key: 'spot:' + x.n + (x.d ? '|' + x.d : ''), pickup: null, spotDate: x.d, label: '🏠 自取：' + x.n + (x.d ? ' ' + shopMd_(x.d) : ''),
      match: function (o) { return o['領貨方式'] === '自取' && o['自取地點'] === x.n && String(o['自取日期'] || '') === x.d; } });
  });
  buckets.push({ key: 'delivery', pickup: null, label: '🚚 配送', match: function (o) { return o['領貨方式'] === '配送'; } });
  // 自取、配送有訂單才列；出攤的場次照舊都列（這團沒有出攤又沒有出攤的訂單就不列）
  buckets = buckets.filter(function (b) { return b.label ? active.some(b.match) : view.methods.indexOf('出攤') !== -1 || active.some(b.match); });
  var prep = buckets.map(function (b) {
    var p = b.pickup;
    var list = active.filter(b.match);
    // 分規格算：key＝商品ID|規格
    var count = {};
    list.forEach(function (o) { shopJson_(o['品項'], []).forEach(function (it) { var k = it.id + '|' + (it.option || ''); count[k] = (count[k] || 0) + (Number(it.qty) || 0); }); });
    var rows = [];
    view.items.forEach(function (it) {
      Object.keys(count).filter(function (k) { return k.split('|')[0] === it.id; }).sort().forEach(function (k) {
        var opt = k.slice(it.id.length + 1);
        var op = opt && it.options ? it.options.options.filter(function (x) { return x.name === opt; })[0] : null;
        rows.push({ id: it.id, option: opt, name: it.name + (opt ? '（' + opt + '）' : ''), unit: it.unit, qty: count[k], price: op && op.price !== null && op.price !== undefined ? op.price : it.price }); // price＝現在的單價（備貨清單顯示，2026/11/4）
      });
    });
    return {
      key: b.key, pickup: p, label: b.label, spotDate: b.spotDate || '', orders: list.length, total: list.reduce(function (n, o) { return n + (Number(o['金額']) || 0); }, 0),
      items: rows
    };
  });
  var sum = function (list) { return list.reduce(function (n, o) { return n + (Number(o['金額']) || 0); }, 0); };
  // 成本：有效訂單的每樣商品份數 × 商品庫的成本
  var costSum = { cost: 0, missing: [] };
  active.forEach(function (o) {
    shopJson_(o['品項'], []).forEach(function (l) {
      var it = view.items.filter(function (x) { return x.id === l.id; })[0];
      var pp = findById_(products, '商品ID', l.id);
      var lc = pp ? stockVariantPrice_(pp, l.option || '').cost : null; // 有規格的照規格的成本
      if (it && lc !== null) costSum.cost += lc * (Number(l.qty) || 0);
      else if (costSum.missing.indexOf(l.name) === -1) costSum.missing.push(l.name);
    });
  });
  return {
    group: view,
    orders: orders.map(function (o) { return shopOrderOut_(o, g, false, true); }),
    prep: prep,
    summary: {
      orders: active.length, total: sum(active),
      paid: sum(active.filter(function (o) { return o['已付款'] === '是'; })),
      unpaid: sum(active.filter(function (o) { return o['已付款'] !== '是'; })),
      picked: active.filter(function (o) { return o['已取貨'] === '是'; }).length,
      confirmed: active.filter(function (o) { return o['已確認'] === '是'; }).length,
      cost: costSum.cost, profit: sum(active) - costSum.cost, costMissing: costSum.missing // 成本、毛利（沒填成本的商品不算，列在 costMissing）
    }
  };
}

/**
 * body = { product: { id?, name, price, cost, unit, description, photo, active, order, stock?,
 *   options: { label, options: [{ name, price, cost, stock?, was? }] } } }
 * stock（數量）：新商品＝初存；修改＝改成這個數量（差多少記盤盈／盤虧）；空白＝不動。有規格的填在每個規格。
 * was＝規格原本的名字（改名時，庫存紀錄跟著改）。有規格時價格可以空白（用第一個規格的價格）。
 */
function adminShopSaveProduct_(body) {
  var p = body.product || {};
  var name = cleanText_(p.name);
  var hasOpts = p.options && Array.isArray(p.options.options) && p.options.options.some(function (o) { return o && cleanText_(o.name); });
  if (hasOpts && (p.price === '' || p.price === undefined || p.price === null)) {
    var firstPriced = p.options.options.filter(function (o) { return o && cleanText_(o.name) && shopInt_(o.price) !== null; })[0];
    if (firstPriced) p.price = firstPriced.price;
  }
  var price = shopInt_(p.price);
  var errors = [];
  var stockOf = function (v) { if (v === '' || v === undefined || v === null) return null; var s = String(v).trim(); return /^\d{1,6}$/.test(s) ? Number(s) : NaN; };
  var wantStock = {}; // 規格名（沒規格＝''）→ 要的數量
  var renames = [];
  if (!name) errors.push('請填商品名稱');
  if (name.length > 40) errors.push('商品名稱太長（最多 40 字）');
  if (price === null) errors.push(hasOpts ? '每個規格的售價請填整數（元）' : '價格請填 0 以上的整數（元）');
  var code = cleanText_(p.code);
  if (code.length > 20) errors.push('編號太長（最多 20 字）');
  var category = cleanText_(p.category);
  if (category.length > 10) errors.push('分類太長（最多 10 字）');
  var cost = p.cost === '' || p.cost === undefined || p.cost === null ? '' : shopInt_(p.cost);
  if (cost === null) errors.push('成本請填 0 以上的整數（元），或空白');
  if (cleanText_(p.unit).length > 6) errors.push('單位太長（例：包、罐、份）');
  if (cleanText_(p.description).length > 300) errors.push('說明太長（最多 300 字）');
  if (p.photo && !/^F-[\w-]+$/.test(String(p.photo))) errors.push('照片代號不對，請重新上傳');
  var more = (Array.isArray(p.photos) ? p.photos : []).map(String).filter(Boolean);
  if (more.some(function (x) { return !/^F-[\w-]+$/.test(x); })) errors.push('照片代號不對，請重新上傳');
  if (more.length > SHOP_MAX_PHOTOS - 1) errors.push('照片最多 ' + SHOP_MAX_PHOTOS + ' 張');
  // 規格：{ label, options: [{ name, price }] }；選項名稱不能重複，價格空白＝商品價格
  var opts = '';
  if (p.options && Array.isArray(p.options.options) && p.options.options.some(function (o) { return o && cleanText_(o.name); })) {
    var label = cleanText_(p.options.label) || '規格';
    var names = {};
    var list = [];
    p.options.options.forEach(function (o) {
      var n = cleanText_(o && o.name);
      if (!n) return;
      if (n.length > 20) errors.push('規格「' + n + '」太長（最多 20 字）');
      if (names[n]) errors.push('規格「' + n + '」重複了');
      names[n] = true;
      var pr = o.price === '' || o.price === undefined || o.price === null ? '' : shopInt_(o.price);
      if (pr === null) errors.push('規格「' + n + '」的價格請填整數，或空白（照商品價格）');
      var oc = o.cost === '' || o.cost === undefined || o.cost === null ? '' : shopInt_(o.cost);
      if (oc === null) errors.push('規格「' + n + '」的成本請填整數，或空白');
      var st = stockOf(o.stock);
      if (st !== st) errors.push('規格「' + n + '」的數量請填 0 以上的整數，或空白');
      else if (st !== null) wantStock[n] = st;
      if (o.was && String(o.was) !== n) renames.push([String(o.was), n]);
      var ob = barcodeClean_(o.barcode);
      if (ob === null) errors.push('規格「' + n + '」的條碼只能英文、數字（4～30 字）');
      list.push({ name: n, price: pr === null ? '' : pr, cost: oc === null ? '' : oc, barcode: ob || '' });
    });
    if (label.length > 10) errors.push('規格名稱太長（例：口味、大小）');
    if (list.length > SHOP_MAX_OPTIONS) errors.push('規格最多 ' + SHOP_MAX_OPTIONS + ' 個選項');
    opts = JSON.stringify({ label: label, options: list });
  }
  var barcode = opts ? '' : barcodeClean_(p.barcode);
  if (barcode === null) errors.push('條碼只能英文、數字（4～30 字）');
  var myCodes = opts ? JSON.parse(opts).options.map(function (o) { return o.barcode; }).filter(Boolean) : [barcode].filter(Boolean);
  if (myCodes.some(function (c, i) { return myCodes.indexOf(c) !== i; })) errors.push('同一個條碼填了兩次');
  if (!opts) {
    var st0 = stockOf(p.stock);
    if (st0 !== st0) errors.push('數量請填 0 以上的整數，或空白');
    else if (st0 !== null) wantStock[''] = st0;
  }
  if (errors.length) throw new ApiError_('VALIDATION', '商品沒有存檔', errors.map(function (m) { return { message: m }; }));
  return withSignupLock_(function () {
    var rows = readTable_(SHEETS.SHOP_PRODUCTS);
    var now = nowString_();
    // 編號：空白就自動給下一個；不能和別的商品重複
    // 空白：照分類給 A001、B001⋯（沒分類＝001⋯）
    if (!code) code = p.id ? (findById_(rows, '商品ID', p.id) || {})['編號'] || nextProductCode_(rows, categoryPrefix_(category)) : nextProductCode_(rows, categoryPrefix_(category));
    if (rows.some(function (r) { return r['商品ID'] !== p.id && String(r['編號'] || '') === code; })) throw new ApiError_('VALIDATION', '商品沒有存檔', [{ message: '編號「' + code + '」已經有別的商品用了' }]);
    var dup = myCodes.map(function (c) { var u = barcodeOwner_(rows, c, p.id || '-', null); return u ? '條碼「' + c + '」已經是「' + u + '」的了' : ''; }).filter(Boolean);
    if (dup.length) throw new ApiError_('VALIDATION', '商品沒有存檔', dup.map(function (m) { return { message: m }; }));
    var values = { '名稱': name, '價格': String(price), '單位': cleanText_(p.unit), '說明': cleanText_(p.description), '照片': p.photo || '',
      '啟用': p.active === false ? '否' : '是', '排序': String(shopInt_(p.order) || 0), '成本': cost === '' ? '' : String(cost),
      '更多照片': more.length ? JSON.stringify(more) : '', '規格': opts, '編號': code, '分類': category, '條碼': barcode || '', '更新時間': now };
    var row;
    if (p.id) {
      row = findById_(rows, '商品ID', p.id);
      if (!row) throw new ApiError_('NOT_FOUND', '找不到這個商品');
      updateRow_(SHEETS.SHOP_PRODUCTS, row, values);
    } else {
      row = Object.assign({ '商品ID': newId_('G'), '建立時間': now }, values);
      appendRows_(SHEETS.SHOP_PRODUCTS, [row]);
    }
    writeDutyLog_('團購商品', (p.id ? '修改' : '新增') + '｜' + name + '｜' + price + ' 元' + adminTag_());
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_PRODUCTS);
    shopProductStock_(row, !p.id, renames, wantStock);
    return { product: shopProductOut_(row) };
  });
}

/**
 * 商品表單的數量（在鎖裡面呼叫）：規格改名→庫存紀錄跟著改；數量→新商品記「初存」，修改記「盤盈／盤虧」補差額。
 */
function shopProductStock_(p, isNew, renames, want) {
  var id = p['商品ID'];
  if (renames.length) {
    readTable_(SHEETS.SHOP_STOCK).forEach(function (r) {
      if (r['商品ID'] !== id) return;
      var m = renames.filter(function (x) { return x[0] === (r['規格'] || ''); })[0];
      if (m) updateRow_(SHEETS.SHOP_STOCK, r, { '規格': m[1] });
    });
    invalidateTable_(SHEETS.SHOP_STOCK);
  }
  var names = Object.keys(want);
  if (!names.length) return;
  var levels = stockLevels_(readTable_(SHEETS.SHOP_STOCK));
  var now = nowString_();
  var batch = newId_('K');
  var add = [];
  names.forEach(function (o) {
    var diff = want[o] - (levels[stockKeyOf_(id, o)] || 0);
    if (!diff) return;
    var vp = stockVariantPrice_(p, o);
    var cost = Number(vp.cost) || 0;
    var q = Math.abs(diff);
    add.push(stockRow_({ now: now, date: todayString_(), type: diff > 0 ? '進' : '出', method: isNew ? '初存' : diff > 0 ? '盤盈' : '盤虧', id: id, option: o,
      qty: q, amount: q * cost, cost: cost, price: vp.price, note: isNew ? '新增商品' : '商品表單改數量', batch: batch }));
  });
  if (!add.length) return;
  appendRows_(SHEETS.SHOP_STOCK, add);
  writeDutyLog_('團購庫存', p['名稱'] + '｜' + add.map(function (r) { return (r['規格'] || '') + (r['類型'] === '進' ? '+' : '-') + r['數量'] + '（' + r['方式'] + '）'; }).join('、') + adminTag_());
  SpreadsheetApp.flush();
  invalidateTable_(SHEETS.SHOP_STOCK);
}

/** body = { group: { id?, name, description, deadline, pickups: [活動ID], items: [{ id, price, limit, perPerson }], payInfo, status } } */
function adminShopSaveGroup_(body) {
  var g = body.group || {};
  var name = cleanText_(g.name);
  var deadline = String(g.deadline || '').trim().replace('T', ' ');
  var errors = [];
  if (!name) errors.push('請填團購名稱');
  if (name.length > 40) errors.push('團購名稱太長（最多 40 字）');
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(deadline) || !isDateString_(deadline.slice(0, 10))) errors.push('請填截止時間（日期和幾點）');
  if (cleanText_(g.description).length > 500) errors.push('說明太長（最多 500 字）');
  if (String(g.payInfo || '').length > 300) errors.push('付款說明太長（最多 300 字）');
  var bank = g.bank || {};
  var bankVals = { '匯款銀行': cleanText_(bank.bank).slice(0, 30), '匯款分行': cleanText_(bank.branch).slice(0, 30),
    '匯款帳號': cleanText_(bank.account).replace(/\s+/g, ''), '匯款戶名': cleanText_(bank.holder).slice(0, 40) };
  if (bankVals['匯款帳號'] && !/^[0-9-]{6,20}$/.test(bankVals['匯款帳號'])) errors.push('銀行帳號請填數字（可以有 -）');
  if (bankVals['匯款帳號'] && !bankVals['匯款銀行']) errors.push('有填帳號，請也填銀行名稱');
  if (g.status && SHOP_GROUP_STATUS.indexOf(g.status) === -1) errors.push('狀態只能是開放或結束');
  // 賣貨便：貼賣場連結，不用選取貨場次、商品、付款說明（下單、付款、取貨都在賣貨便）
  var link = String(g.link || '').trim();
  var external = g.mode === '賣貨便' || !!link;
  if (external && !/^https:\/\/[^\s<>"']+$/.test(link)) errors.push('請貼上賣貨便的賣場連結（https:// 開頭）');
  if (link.length > 500) errors.push('賣場連結太長');
  var cover = String(g.cover || '').trim();
  if (cover && !/^[^\s<>"'&]{1,80}$/.test(cover)) errors.push('封面照片不對，請重新上傳');
  var duties = readTableCached_(SHEETS.DUTIES);
  // 取貨場次：可以不選（2026/10/10，使用者不需要）
  // 領貨方式（2026/11/3）：沒帶的（舊畫面）＝出攤
  var methods = external ? [] : Array.isArray(g.methods) ? SHOP_METHODS.filter(function (m) { return g.methods.indexOf(m) !== -1; }) : ['出攤'];
  if (!external && !methods.length) errors.push('請至少勾一種領貨方式');
  var spots = [];
  if (methods.indexOf('自取') !== -1) {
    (Array.isArray(g.spots) ? g.spots : []).forEach(function (s) {
      var sn = cleanText_(s && s.name).slice(0, 20);
      var sa = cleanText_(s && s.address).slice(0, 100);
      var so = cleanText_(s && s.note).slice(0, 40);
      var sd = shopDates_(s && s.dates);
      if (!sn && !sa && !so && !sd.length) return;
      if (!sn) errors.push('自取地點請填名稱（例：竹北）');
      else if (spots.some(function (x) { return x.name === sn; })) errors.push('自取地點「' + sn + '」重複了');
      else if (sd.length > 30) errors.push('「' + sn + '」的自取日期太多了（最多 30 天）');
      else spots.push(sd.length ? { name: sn, address: sa, note: so, dates: sd } : { name: sn, address: sa, note: so });
    });
    if (!spots.length) errors.push('勾了自取，請至少填一個自取地點');
  }
  if (String(g.deliveryNote || '').length > 200) errors.push('配送說明太長（最多 200 字）');
  // 取貨場次：行事曆的活動（活動ID 字串或 { id }）、自己加的（{ id?, date, startTime, location }，2026/11/25）
  var pickupEntries = [];
  (external || methods.indexOf('出攤') === -1 ? [] : Array.isArray(g.pickups) ? g.pickups : []).forEach(function (p) {
    if (typeof p === 'string' || (p && !p.date && !p.startTime && !p.location)) {
      var did = String(typeof p === 'string' ? p : p && p.id || '');
      if (!did) return;
      if (!findById_(duties, '勤務ID', did)) errors.push('有一個取貨場次找不到（可能活動被刪掉了）');
      else if (!pickupEntries.some(function (e) { return e.id === did; })) pickupEntries.push({ id: did });
      return;
    }
    var date = String(p.date || '').trim();
    var time = String(p.startTime || '').trim();
    var loc = cleanText_(p.location).slice(0, 40);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { errors.push('取貨場次請填日期' + (loc ? '（' + loc + '）' : '')); return; }
    if (time && !/^\d{2}:\d{2}$/.test(time)) { errors.push('取貨場次的時間不對（例：10:00）'); return; }
    if (!loc) { errors.push('取貨場次請填地點（' + date + '）'); return; }
    var pid = /^P-[\w-]{1,40}$/.test(String(p.id || '')) ? String(p.id) : newId_('P');
    if (pickupEntries.some(function (e) { return e.date === date && e.startTime === time && e.location === loc; })) { errors.push('取貨場次「' + date + ' ' + loc + '」重複了'); return; }
    pickupEntries.push({ id: pid, date: date, startTime: time, location: loc });
  });
  if (pickupEntries.length > 30) errors.push('取貨場次太多了（最多 30 場）');
  var pickups = pickupEntries.map(function (e) { return e.id; });
  var pickupCell = pickupEntries.some(function (e) { return e.date; }) ? JSON.stringify(pickupEntries) : pickups.join(','); // 都是活動就照舊存逗號
  var products = readTable_(SHEETS.SHOP_PRODUCTS);
  var items = [];
  (external ? [] : Array.isArray(g.items) ? g.items : []).forEach(function (it) {
    var p = it && findById_(products, '商品ID', it.id);
    if (!p) { errors.push('有一個商品找不到，請重新整理'); return; }
    var price = it.price === '' || it.price === undefined || it.price === null ? '' : shopInt_(it.price);
    var limit = it.limit === '' || it.limit === undefined || it.limit === null ? '' : it.limit === 'stock' ? 'stock' : shopInt_(it.limit); // stock＝照庫存
    var per = it.perPerson === '' || it.perPerson === undefined || it.perPerson === null ? '' : shopInt_(it.perPerson);
    if (price === null) errors.push('「' + p['名稱'] + '」的價格請填整數');
    if (limit === null || limit === 0) errors.push('「' + p['名稱'] + '」的限量請填 1 以上的整數，或空白（不限）');
    if (per === null || per === 0) errors.push('「' + p['名稱'] + '」的每人上限請填 1 以上的整數，或空白（不限）');
    items.push({ id: p['商品ID'], price: price === '' ? '' : price, limit: limit === '' ? '' : limit, perPerson: per === '' ? '' : per, featured: it.featured ? true : undefined }); // featured：🔥 強力推薦
  });
  if (!external && !items.length) errors.push('請至少選一樣商品');
  if (errors.length) throw new ApiError_('VALIDATION', '團購沒有存檔', errors.map(function (m) { return { message: m }; }));
  return withSignupLock_(function () {
    var rows = readTable_(SHEETS.SHOP_GROUPS);
    var orders = readTable_(SHEETS.SHOP_ORDERS);
    var now = nowString_();
    var values = { '名稱': name, '說明': cleanText_(g.description), '截止時間': deadline, '取貨場次': pickupCell, '商品設定': JSON.stringify(items),
      '付款說明': external ? '' : String(g.payInfo || '').trim(), '狀態': g.status || '開放', '更新時間': now,
      '賣場連結': external ? link : '', '封面': cover,
      '匯款銀行': external ? '' : bankVals['匯款銀行'], '匯款分行': external ? '' : bankVals['匯款分行'], '匯款帳號': external ? '' : bankVals['匯款帳號'], '匯款戶名': external ? '' : bankVals['匯款戶名'],
      '團購網頁': !external ? '是' : '', // 2026/11/4：行事曆下單的團一律放到植素園happy購（規格 0.6.3）
      '領貨方式': methods.join(','), '自取地點': spots.length ? JSON.stringify(spots) : '', '配送說明': methods.indexOf('配送') !== -1 ? cleanText_(g.deliveryNote) : '' };
    var warnings = [];
    var moved = 0;
    var row;
    if (g.id) {
      row = findById_(rows, '團購ID', g.id);
      if (!row) throw new ApiError_('NOT_FOUND', '找不到這次團購');
      var sold = shopSold_(orders, row['團購ID']);
      items.forEach(function (it) {
        var p = findById_(products, '商品ID', it.id);
        if (typeof it.limit === 'number' && (sold[it.id] || 0) > it.limit) warnings.push('「' + p['名稱'] + '」已經訂了 ' + sold[it.id] + ' 份，比限量多');
      });
      Object.keys(sold).forEach(function (id) {
        if (sold[id] && !items.some(function (it) { return it.id === id; })) { var p = findById_(products, '商品ID', id); warnings.push('「' + (p ? p['名稱'] : id) + '」拿掉了，但已經有人訂（訂單還在）'); }
      });
      var removed = shopPickupEntries_(row).map(function (e) { return e.id; }).filter(function (id) { return id && pickups.indexOf(id) === -1; });
      // 刪場次時把訂單移到別場（2026/11/30）：moves = [{ from: 拿掉的場次, to: 還在的場次 }]
      var moveTo = {};
      (Array.isArray(g.moves) ? g.moves : []).forEach(function (m) {
        var from = String(m && m.from || ''), to = String(m && m.to || '');
        if (from && to && removed.indexOf(from) !== -1 && pickups.indexOf(to) !== -1) moveTo[from] = to;
      });
      if (Object.keys(moveTo).length) {
        var newPk = {};
        shopPickups_({ '取貨場次': pickupCell }).forEach(function (p) { newPk[p.id] = p; });
        orders.forEach(function (o) {
          if (o['團購ID'] !== row['團購ID'] || o['狀態'] === '已取消' || (o['領貨方式'] || '出攤') !== '出攤' || !moveTo[o['取貨活動ID']]) return;
          var to = newPk[moveTo[o['取貨活動ID']]];
          if (!to) return;
          updateRow_(SHEETS.SHOP_ORDERS, o, { '取貨活動ID': to.id, '取貨日期': to.date, '更新時間': now });
          moved++;
        });
        if (moved) { invalidateTable_(SHEETS.SHOP_ORDERS); writeDutyLog_('團購', '換場次｜' + name + '｜' + moved + ' 張訂單' + adminTag_()); }
      }
      removed.forEach(function (id) {
        var n = orders.filter(function (o) { return o['團購ID'] === row['團購ID'] && o['狀態'] !== '已取消' && o['取貨活動ID'] === id; }).length;
        if (n) warnings.push('拿掉的取貨場次還有 ' + n + ' 張訂單（訂單還在，請通知他們改場次）');
      });
      updateRow_(SHEETS.SHOP_GROUPS, row, values);
    } else {
      row = Object.assign({ '團購ID': newId_('B'), '建立者': ADMIN_SESSION_ ? ADMIN_SESSION_.account : '', '建立時間': now }, values);
      appendRows_(SHEETS.SHOP_GROUPS, [row]);
    }
    var remindAt = shopScheduleDeadlinePush_(row); // 截止前一天晚上 8 點自動提醒
    writeDutyLog_('團購', (g.id ? '修改' : '開團') + '｜' + name + '｜截止 ' + deadline + '｜' + (external ? '賣貨便' : items.length + ' 樣商品') + (values['狀態'] === '結束' ? '｜已結束' : '') + adminTag_());
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_GROUPS);
    return { id: row['團購ID'], warnings: warnings, remindAt: remindAt || '', moved: moved };
  });
}

/** body = { id }：沒有有效訂單才能刪 */
/**
 * 刪除商品：body = { id }。只能刪「停用」的；還在開放中的團購裡就不能刪（先把團購結束或拿掉這樣商品）。
 * 以前的訂單品項是下單當下記的名稱、價格，不受影響；庫存紀錄留著（商品名稱顯示「已刪除」）。
 */
function adminShopDeleteProduct_(body) {
  return withSignupLock_(function () {
    var p = findById_(readTable_(SHEETS.SHOP_PRODUCTS), '商品ID', body.id);
    if (!p) throw new ApiError_('NOT_FOUND', '找不到這個商品，可能已經刪掉了');
    if (p['啟用'] !== '否') throw new ApiError_('FORBIDDEN', '要先停用才能刪除');
    var inUse = readTable_(SHEETS.SHOP_GROUPS).filter(function (g) {
      return g['狀態'] !== '結束' && shopJson_(g['商品設定'], []).some(function (it) { return it.id === p['商品ID']; });
    });
    if (inUse.length) throw new ApiError_('FORBIDDEN', '「' + inUse[0]['名稱'] + '」還在賣這樣商品，請先把那次團購結束，或從團購拿掉這樣商品');
    getSheet_(SHEETS.SHOP_PRODUCTS).deleteRow(p._row);
    writeDutyLog_('團購商品', '刪除｜' + (p['編號'] ? p['編號'] + ' ' : '') + p['名稱'] + adminTag_());
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_PRODUCTS);
    return { deleted: true };
  });
}

function adminShopDeleteGroup_(body) {
  return withSignupLock_(function () {
    var row = findById_(readTable_(SHEETS.SHOP_GROUPS), '團購ID', body.id);
    if (!row) throw new ApiError_('NOT_FOUND', '找不到這次團購');
    var n = readTable_(SHEETS.SHOP_ORDERS).filter(function (o) { return o['團購ID'] === row['團購ID'] && o['狀態'] !== '已取消'; }).length;
    if (n) throw new ApiError_('FORBIDDEN', '還有 ' + n + ' 張訂單，不能刪除；不賣了請改成「結束」');
    getSheet_(SHEETS.SHOP_GROUPS).deleteRow(row._row);
    shopScheduleDeadlinePush_(row, true); // 還沒送出的截止提醒一起刪
    writeDutyLog_('團購', '刪除｜' + row['名稱'] + adminTag_(), rowSnapshot_(SHEETS.SHOP_GROUPS, row));
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_GROUPS);
    return { deleted: true };
  });
}

/** body = { orderId, picked?, paid?, confirmed?, note?, cancel? }：取貨打勾、付款打勾、備註、取消（管理者不受截止限制） */
function adminShopOrderSet_(body) {
  return withSignupLock_(function () {
    var o = findById_(readTable_(SHEETS.SHOP_ORDERS), '訂單ID', body.orderId);
    if (!o) throw new ApiError_('NOT_FOUND', '找不到這張訂單');
    var ch = {};
    var what = [];
    if (body.picked !== undefined) { ch['已取貨'] = body.picked ? '是' : ''; what.push(body.picked ? '已取貨' : '改成還沒取貨'); }
    if (body.paid !== undefined) { ch['已付款'] = body.paid ? '是' : ''; what.push(body.paid ? '已付款' : '改成還沒付款'); }
    if (body.confirmed !== undefined) { ch['已確認'] = body.confirmed ? '是' : ''; what.push(body.confirmed ? '訂單已確認' : '改成還沒確認'); }
    if (body.note !== undefined) { ch['備註'] = cleanText_(body.note).slice(0, 100); what.push('備註'); }
    if (body.cancel !== undefined) { ch['狀態'] = body.cancel ? '已取消' : '有效'; what.push(body.cancel ? '取消' : '恢復'); }
    if (!what.length) throw new ApiError_('BAD_REQUEST', '沒有要改的');
    if (body.cancel !== undefined || body.paid !== undefined || body.picked !== undefined) ledgerLockCheck_(o['建立時間'], '那一年的團購訂單');
    if (body.cancel === false) {
      // 恢復訂單：限量要夠
      var orders = readTable_(SHEETS.SHOP_ORDERS);
      var g = findById_(readTable_(SHEETS.SHOP_GROUPS), '團購ID', o['團購ID']);
      if (g) {
        var view = shopGroupView_(g, readTable_(SHEETS.SHOP_PRODUCTS), orders);
        var errs = shopValidate_({ group: view, sold: shopSold_(orders, g['團購ID'], o['訂單ID']), now: shopNowMinute_(), admin: true },
          { pickupId: o['取貨活動ID'], items: shopJson_(o['品項'], []), pay: o['付款方式'], last5: o['末五碼'],
            method: o['領貨方式'] || '出攤', spot: o['自取地點'] || '', spotDate: o['自取日期'] || '', address: o['地址'] || '' });
        if (errs.length) throw new ApiError_('VALIDATION', '沒有恢復', errs);
      }
    }
    ch['更新時間'] = nowString_();
    var before = rowSnapshot_(SHEETS.SHOP_ORDERS, o);
    updateRow_(SHEETS.SHOP_ORDERS, o, ch);
    // 庫存（2026/10/13 起一下單就扣）：取消訂單還回去、恢復再扣；取貨打勾不動庫存
    if (body.cancel !== undefined) { stockMigrateOrders_(); stockSyncOrder_(o); }
    ledgerSyncOrder_(o); // 記帳：已付款＝銷貨收入、已取貨沒付＝應收帳款
    writeDutyLog_('團購訂單', o['姓名'] + '｜' + what.join('、') + adminTag_(), before);
    SpreadsheetApp.flush();
    invalidateTable_(SHEETS.SHOP_ORDERS);
    return { order: shopOrderOut_(o, null, false, true) };
  });
}

// ---------- 通知（5d） ----------

/** 某人某天要取的團購（有效、還沒取貨）：給每日提醒用 [{ group, items, total, pay, paid, last5, location, time }] */
function shopPickupsFor_(name, date) {
  var who = normalizeName_(name);
  if (!who) return [];
  var groups = readTableCached_(SHEETS.SHOP_GROUPS);
  return readTableCached_(SHEETS.SHOP_ORDERS).filter(function (o) {
    return o['取貨日期'] === date && o['狀態'] !== '已取消' && o['已取貨'] !== '是' && o['來源'] !== '團購網頁' && normalizeName_(o['姓名']) === who;
  }).map(function (o) {
    var g = findById_(groups, '團購ID', o['團購ID']);
    var pk = g ? shopPickups_(g).filter(function (p) { return p.id === o['取貨活動ID']; })[0] : null;
    return {
      group: g ? g['名稱'] : '', groupId: o['團購ID'], items: shopJson_(o['品項'], []).map(function (it) { return { name: it.name, qty: it.qty, unit: it.unit || '' }; }),
      total: Number(o['金額']) || 0, pay: o['付款方式'], paid: o['已付款'] === '是', last5: o['末五碼'] || '',
      location: pk ? pk.location : '', time: pk ? pk.startTime : ''
    };
  });
}

/** 這一天有團購要取的人（名字 → true），每日提醒決定要不要送 */
function shopPickupNames_(date) {
  var out = {};
  readTableCached_(SHEETS.SHOP_ORDERS).forEach(function (o) {
    if (o['取貨日期'] === date && o['狀態'] !== '已取消' && o['已取貨'] !== '是' && o['來源'] !== '團購網頁') out[normalizeName_(o['姓名'])] = true;
  });
  return out;
}

/**
 * 開團、改截止時間時：排一則「團購明天截止」推播（截止日前一天晚上 8 點；已經過了就不排）。
 * 先刪掉這次團購還沒送出的自動提醒再排；團購結束或刪除就不排。在 withSignupLock_ 裡呼叫。
 */
function shopScheduleDeadlinePush_(g, removeOnly) {
  var url = '#/shop/' + g['團購ID'];
  var old = readTable_(SHEETS.PUSH_PLANS).filter(function (r) { return r['狀態'] === '排定' && r['建立帳號'] === '自動' && r['網址'] === url; });
  if (old.length) deleteRows_(SHEETS.PUSH_PLANS, old.map(function (r) { return r._row; }));
  if (removeOnly || g['狀態'] === '結束' || !g['截止時間']) return null;
  var at = addDaysStr_(g['截止時間'].slice(0, 10), -1) + ' 20:00';
  if (at <= shopNowMinute_()) return null;
  var row = {
    '推播ID': newId_('P'), '類別': '植素', '勤務ID': g['團購ID'], '日期': '', '標題': '🛒 團購明天截止：' + g['名稱'],
    '內容': '⏰ ' + g['截止時間'] + ' 截止\n還沒訂的快來看看，訂過的可以再確認一下 😊', '網址': url, '預定時間': at,
    '狀態': '排定', '送出時間': '', '手機數': '', '建立帳號': '自動', '建立時間': nowString_(), '備註': '團購截止前一天自動提醒'
  };
  appendRows_(SHEETS.PUSH_PLANS, [row]);
  return at;
}
