// 團購（Shop.gs，規格 0.6）：商品庫、開團、下單與改單、限量與每人上限、截止、我的團購、後台的備貨清單與取貨名單、權限。
// 執行：在專案根目錄執行 node --test。名字一律用假名。
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv } = require('./env');

const OCT_1 = Date.UTC(2026, 9, 1, 2, 0, 0); // 台北 10/1 10:00

function setup() {
  const env = createEnv(OCT_1, { shumeizi: true });
  const token = env.post({ action: 'adminLogin', password: 'test-pass' }).data.token;
  const call = (action, body) => env.post(Object.assign({ action, token }, body));
  const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r.error)); return r.data; };
  // 取貨場次：兩場植素園出攤
  const ids = ok(call('adminCreateDuties', { duties: [
    { name: '植素園出攤', category: '植素', nature: '出攤', start: '2026-10-18', startTime: '09:00', location: '宏宗聖堂道學院', positions: [{ name: '參加', min: '0' }] },
    { name: '植素園出攤', category: '植素', nature: '出攤', start: '2026-10-25', startTime: '09:00', location: '安東彌勒山', positions: [{ name: '參加', min: '0' }] }
  ] })).ids;
  const tofu = ok(call('adminShopSaveProduct', { product: { name: '手工豆腐', price: '60', unit: '盒', description: '當天現做' } })).product;
  const jam = ok(call('adminShopSaveProduct', { product: { name: '果醬', price: 150, unit: '罐' } })).product;
  const gid = ok(call('adminShopSaveGroup', { group: {
    name: '十月植素園團購', description: '歡迎大家', deadline: '2026-10-15 22:00', pickups: ids, payInfo: '轉帳：測試銀行 000-000000',
    items: [{ id: tofu.id, price: '', limit: '', perPerson: '' }, { id: jam.id, price: '120', limit: '5', perPerson: '2' }]
  } })).id;
  const order = (body) => env.post(Object.assign({ action: 'shopOrder', groupId: gid, pickupId: ids[0], pay: '現場' }, body));
  return { env, call, ok, ids, tofu, jam, gid, order };
}

test('開團後大家看得到：商品、價格（這次的價格）、剩幾份；看不到付款說明', () => {
  const { env, ok, tofu, jam } = setup();
  const shop = ok(env.get({ action: 'getShop' }));
  assert.equal(shop.groups.length, 1);
  const g = shop.groups[0];
  assert.equal(g.name, '十月植素園團購');
  assert.equal(g.closed, false);
  assert.equal(g.pickups.length, 2);
  assert.deepEqual(g.items.map((x) => [x.id, x.price, x.left]), [[tofu.id, 60, null], [jam.id, 120, 5]]);
  assert.equal(g.payInfo, undefined);
  assert.equal(g.transferInfo, undefined, '轉帳帳號只在下單後顯示');
  assert.equal(g.hasPayInfo, true);
});

test('下單：第一次來要選管道；算金額；轉帳顯示付款說明；同一個人再下單＝修改同一張', () => {
  const { env, ok, tofu, jam, order } = setup();
  assert.match(JSON.stringify(order({ name: '王小明', items: [{ id: tofu.id, qty: 2 }] }).error), /怎麼認識/);
  const a = ok(order({ name: '王小明', source: '官方 LINE', items: [{ id: tofu.id, qty: 2 }, { id: jam.id, qty: 1 }], pay: '轉帳' }));
  assert.equal(a.updated, false);
  assert.equal(a.order.total, 2 * 60 + 120);
  assert.equal(a.order.payInfo, '轉帳：測試銀行 000-000000');
  assert.equal(a.order.pickup.location, '宏宗聖堂道學院');
  // 再下一次＝改同一張（不用再選管道）
  const b = ok(order({ name: '王小明', items: [{ id: tofu.id, qty: 1 }], pay: '現場' }));
  assert.equal(b.updated, true);
  assert.equal(b.order.id, a.order.id);
  assert.equal(b.order.total, 60);
  assert.equal(b.order.payInfo, undefined, '現場付款不顯示轉帳資訊');
  assert.equal(env.sheets['團購訂單'].data.length, 2, '只有一張訂單');
  // 第一次下單的人記進成員（待確認、管道）
  const m = env.sheets['成員'].data.find((r) => r[0] === '王小明');
  assert.ok(m.includes('官方 LINE'));
});

test('規則：至少一樣、數量是整數、限量（所有訂單加總）、每人上限、取貨場次要是這次的、付款方式', () => {
  const { env, ok, tofu, jam, order } = setup();
  const msg = (r) => JSON.stringify(r.error);
  assert.match(msg(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 0 }] })), /至少選一樣/);
  assert.match(msg(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 1.5 }] })), /數量不對/);
  assert.match(msg(order({ name: '測試甲', source: '官網', items: [{ id: jam.id, qty: 3 }] })), /每人最多 2 罐/);
  assert.match(msg(order({ name: '測試甲', source: '官網', pickupId: 'D-x', items: [{ id: tofu.id, qty: 1 }] })), /取貨場次/);
  assert.match(msg(order({ name: '測試甲', source: '官網', pay: '刷卡', items: [{ id: tofu.id, qty: 1 }] })), /付款方式/);
  assert.match(msg(order({ name: '測試甲', source: '官網', pay: '轉帳', last5: '12a', items: [{ id: tofu.id, qty: 1 }] })), /末五碼/);
  ok(order({ name: '測試甲', source: '官網', items: [{ id: jam.id, qty: 2 }] }));
  ok(order({ name: '測試乙', source: '官網', items: [{ id: jam.id, qty: 2 }] }));
  assert.match(msg(order({ name: '測試丙', source: '官網', items: [{ id: jam.id, qty: 2 }] })), /只剩 1 罐/);
  ok(order({ name: '測試丙', source: '官網', items: [{ id: jam.id, qty: 1 }] }));
  assert.match(msg(order({ name: '測試丁', source: '官網', items: [{ id: jam.id, qty: 1 }] })), /賣完/);
  assert.equal(ok(env.get({ action: 'getShop' })).groups[0].items[1].left, 0);
  // 改自己的單：自己原本的份數不算在別人那邊
  ok(order({ name: '測試甲', items: [{ id: jam.id, qty: 2 }, { id: tofu.id, qty: 1 }] }));
});

test('我的團購、取消（份數還回去）、補末五碼；名字不對不能動別人的', () => {
  const { env, ok, jam, order } = setup();
  const o = ok(order({ name: '測試甲', source: '官網', items: [{ id: jam.id, qty: 2 }], pay: '轉帳' })).order;
  const mine = ok(env.post({ action: 'shopMyOrders', name: '測試甲' }));
  assert.equal(mine.orders.length, 1);
  assert.equal(mine.orders[0].groupName, '十月植素園團購');
  assert.equal(mine.orders[0].payInfo, '轉帳：測試銀行 000-000000');
  assert.equal(env.post({ action: 'shopSetLast5', orderId: o.id, name: '測試乙', last5: '12345' }).error.code, 'FORBIDDEN');
  assert.equal(ok(env.post({ action: 'shopSetLast5', orderId: o.id, name: '測試甲', last5: '12345' })).last5, '12345');
  assert.equal(env.post({ action: 'shopCancel', orderId: o.id, name: '測試乙' }).error.code, 'FORBIDDEN');
  const c = ok(env.post({ action: 'shopCancel', orderId: o.id, name: '測試甲' }));
  assert.equal(c.paidByTransfer, true, '轉帳過的取消要提醒退款');
  assert.equal(ok(env.get({ action: 'getShop' })).groups[0].items[1].left, 5);
  assert.equal(ok(env.post({ action: 'shopMyOrders', name: '測試甲' })).orders.length, 0);
});

test('截止後：大家不能下單、改單、取消；管理者可以幫人下單；補末五碼還可以', () => {
  const { env, call, ok, tofu, gid, ids, order } = setup();
  const o = ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 1 }], pay: '轉帳' })).order;
  env.clock.now = Date.UTC(2026, 9, 15, 14, 1); // 台北 10/15 22:01
  assert.equal(ok(env.get({ action: 'getShop' })).groups[0].closed, true);
  assert.match(JSON.stringify(order({ name: '測試乙', source: '官網', items: [{ id: tofu.id, qty: 1 }] }).error), /截止時間/);
  assert.match(JSON.stringify(order({ name: '測試甲', items: [{ id: tofu.id, qty: 3 }] }).error), /截止時間/);
  assert.equal(env.post({ action: 'shopCancel', orderId: o.id, name: '測試甲' }).error.code, 'FORBIDDEN');
  ok(env.post({ action: 'shopSetLast5', orderId: o.id, name: '測試甲', last5: '54321' }));
  const a = ok(call('adminShopOrder', { groupId: gid, name: '測試乙', source: '不確定', pickupId: ids[1], items: [{ id: tofu.id, qty: 4 }], pay: '現場', note: '電話訂的' }));
  assert.equal(a.order.total, 240);
});

test('後台：備貨清單（每場每項幾份）、總覽、取貨與付款打勾、恢復要看限量；有訂單不能刪團', () => {
  const { call, ok, tofu, jam, gid, ids, order } = setup();
  const a = ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 2 }, { id: jam.id, qty: 1 }] })).order;
  ok(order({ name: '測試乙', source: '官網', items: [{ id: tofu.id, qty: 3 }], pickupId: ids[1], pay: '轉帳' }));
  const d = ok(call('adminShopGroup', { id: gid }));
  assert.equal(d.group.payInfo, '轉帳：測試銀行 000-000000');
  assert.deepEqual(d.prep.map((p) => [p.pickup.date, p.orders, p.total, p.items.map((i) => i.name + i.qty).join()]),
    [['2026-10-18', 1, 240, '手工豆腐2,果醬1'], ['2026-10-25', 1, 180, '手工豆腐3']]);
  const { orders, total, paid, unpaid, picked } = d.summary;
  assert.deepEqual({ orders, total, paid, unpaid, picked }, { orders: 2, total: 420, paid: 0, unpaid: 420, picked: 0 });
  ok(call('adminShopOrderSet', { orderId: a.id, picked: true, paid: true, note: '已取' }));
  const d2 = ok(call('adminShopGroup', { id: gid }));
  assert.deepEqual([d2.summary.paid, d2.summary.picked], [240, 1]);
  assert.equal(call('adminShopDeleteGroup', { id: gid }).error.code, 'FORBIDDEN');
  // 取消後再恢復：限量不夠就不能恢復
  ok(call('adminShopOrderSet', { orderId: a.id, cancel: true }));
  ok(order({ name: '測試丙', source: '官網', items: [{ id: jam.id, qty: 2 }] }));
  ok(order({ name: '測試丁', source: '官網', items: [{ id: jam.id, qty: 2 }] }));
  ok(order({ name: '測試戊', source: '官網', items: [{ id: jam.id, qty: 1 }] }));
  assert.match(JSON.stringify(call('adminShopOrderSet', { orderId: a.id, cancel: false }).error), /賣完/);
  // 管理者看得到所有團購與可以選的取貨場次
  const all = ok(call('adminShop', {}));
  assert.equal(all.groups[0].orders, 4);
  assert.ok(all.duties.some((x) => x.id === ids[0]));
  assert.equal(all.products.length, 2);
});

test('開團的檢查：名稱、截止時間、商品、限量格式（取貨場次可以不選）', () => {
  const { call, tofu, ids } = setup();
  const r = call('adminShopSaveGroup', { group: { name: '', deadline: '10/15', pickups: [], items: [{ id: tofu.id, limit: '0' }] } });
  const m = JSON.stringify(r.error);
  assert.match(m, /團購名稱/);
  assert.match(m, /截止時間/);
  assert.doesNotMatch(m, /取貨場次/); // 取貨場次可以不選（2026/10/10）
  assert.match(m, /限量/);
  assert.match(JSON.stringify(call('adminShopSaveGroup', { group: { name: 'x', deadline: '2026-10-15 22:00', pickups: ids, items: [] } }).error), /至少選一樣商品/);
  assert.match(JSON.stringify(call('adminShopSaveProduct', { product: { name: '', price: 'abc' } }).error), /商品名稱.*價格|價格.*商品名稱/s);
});

test('權限：植素帳號可以開團、管訂單；志工帳號不行；唯讀只能看', () => {
  const { env, call, ok, tofu, ids } = setup();
  const save = (account, role) => ok(call('adminSaveAccount', { account: { account, role, password: 'abc12345' } }));
  save('植素組', '植素');
  save('志工組', '勤務');
  save('查看用', '唯讀');
  const login = (a) => env.post({ action: 'adminLogin', account: a, password: 'abc12345' }).data.token;
  const as = (tok, action, body) => env.post(Object.assign({ action, token: tok }, body));
  const zs = login('植素組');
  const vol = login('志工組');
  const ro = login('查看用');
  const g = { name: '十一月團購', deadline: '2026-11-15 22:00', pickups: ids, items: [{ id: tofu.id }] };
  assert.equal(as(zs, 'adminShopSaveGroup', { group: g }).ok, true);
  assert.equal(as(vol, 'adminShopSaveGroup', { group: g }).error.code, 'FORBIDDEN');
  assert.equal(as(ro, 'adminShopSaveProduct', { product: { name: 'x', price: 1 } }).error.code, 'FORBIDDEN');
  assert.equal(as(ro, 'adminShop', {}).ok, true);
});

test('通知：開團自動排「明天截止」推播（截止前一天 20:00）；改截止時間會重排；結束、刪除就不送', () => {
  const { env, call, ok, gid, tofu, ids } = setup();
  env.fn('ensurePushKeys_')();
  const autos = () => env.fn('readTable_')(env.fn('SHEETS').PUSH_PLANS).filter((r) => r['建立帳號'] === '自動');
  assert.deepEqual(autos().map((r) => [r['預定時間'], r['網址'], r['狀態']]), [['2026-10-14 20:00', '#/shop/' + gid, '排定']]);
  const g = { id: gid, name: '十月植素園團購', deadline: '2026-10-16 22:00', pickups: ids, items: [{ id: tofu.id }] };
  assert.equal(ok(call('adminShopSaveGroup', { group: g })).remindAt, '2026-10-15 20:00');
  assert.deepEqual(autos().map((r) => r['預定時間']), ['2026-10-15 20:00'], '只留一則');
  // 到了時間送出
  env.clock.now = Date.UTC(2026, 9, 15, 12, 1); // 台北 10/15 20:01
  assert.equal(env.fn('runDuePushPlans_')().sent, 1);
  assert.equal(autos()[0]['狀態'], '已送出');
  // 再開一團、結束了才到時間：不送
  const g2 = ok(call('adminShopSaveGroup', { group: { name: '十一月團購', deadline: '2026-11-15 22:00', pickups: ids, items: [{ id: tofu.id }] } })).id;
  ok(call('adminShopSaveGroup', { group: { id: g2, name: '十一月團購', deadline: '2026-11-15 22:00', pickups: ids, items: [{ id: tofu.id }], status: '結束' } }));
  assert.equal(autos().filter((r) => r['網址'] === '#/shop/' + g2).length, 0, '結束的團購不排');
  const g3 = ok(call('adminShopSaveGroup', { group: { name: '十二月團購', deadline: '2026-12-15 22:00', pickups: ids, items: [{ id: tofu.id }] } })).id;
  ok(call('adminShopDeleteGroup', { id: g3 }));
  assert.equal(autos().filter((r) => r['網址'] === '#/shop/' + g3).length, 0, '刪除的團購一起刪');
});

test('通知：後台推播可以選團購（點了打開團購頁）；明天要取貨的人，每日提醒附上取貨內容', () => {
  const { env, call, ok, gid, tofu, ids, order } = setup();
  env.fn('ensurePushKeys_')();
  const r = ok(call('adminPushSave', { plan: { shopId: gid, title: '🛒 團購開跑了', body: '快來看看', now: true } }));
  const p = r.plans.find((x) => x.title === '🛒 團購開跑了');
  assert.equal(p.url, '#/shop/' + gid);
  assert.equal(p.shopId, gid);
  ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 2 }], pay: '轉帳' }));
  env.clock.now = Date.UTC(2026, 9, 17, 12, 0); // 台北 10/17 20:00，明天 10/18 取貨
  const A = 'https://fcm.googleapis.com/fcm/send/me-device-1';
  env.post({ action: 'pushSubscribe', endpoint: A });
  ok(env.post({ action: 'pushSetName', endpoint: A, name: '測試甲' }));
  assert.ok(env.fn('dailyPushEndpoints_')('tomorrow').includes(A));
  const s = ok(env.get({ action: 'pushSummary', id: env.fn('pushIdOf_')(A) }));
  assert.equal(s.pickups.length, 1);
  assert.deepEqual([s.pickups[0].group, s.pickups[0].total, s.pickups[0].location, s.pickups[0].items[0].qty], ['十月植素園團購', 120, '宏宗聖堂道學院', 2]);
  assert.ok(ids.length);
});

test('賣貨便團購：貼賣場連結就好，不用選商品、取貨場次；行事曆不收訂單；截止後不列出來', () => {
  const { env, call, ok } = setup();
  const bad = call('adminShopSaveGroup', { group: { mode: '賣貨便', name: '賣貨便團購', deadline: '2026-10-20 22:00', link: 'javascript:alert(1)' } });
  assert.equal(bad.error.code, 'VALIDATION');
  assert.match(JSON.stringify(bad.error), /賣場連結/);
  const id = ok(call('adminShopSaveGroup', { group: { mode: '賣貨便', name: '賣貨便團購', description: '7-11 取貨', deadline: '2026-10-20 22:00',
    link: 'https://myship.7-11.com.tw/general/detail/GM0000000000000', cover: 'F-test1', pickups: ['x'], items: [{ id: 'nope' }], payInfo: '不該存' } })).id;
  const g = ok(env.get({ action: 'getShop' })).groups.find((x) => x.id === id);
  assert.equal(g.link, 'https://myship.7-11.com.tw/general/detail/GM0000000000000');
  assert.equal(g.cover, 'F-test1');
  assert.deepEqual([g.pickups.length, g.items.length, g.hasPayInfo], [0, 0, false]);
  const r = env.post({ action: 'shopOrder', groupId: id, name: '測試甲', pickupId: 'x', pay: '現場', items: [] });
  assert.equal(r.ok, false);
  assert.match(JSON.stringify(r.error), /請到賣貨便下單/);
  assert.equal(ok(call('adminShop', {})).groups.find((x) => x.id === id).link, g.link);
  // 截止前一天的提醒照排
  assert.ok(env.sheets['推播排程'].data.some((row) => row.includes('#/shop/' + id)));
  // 截止後大家看不到
  env.clock.now = Date.UTC(2026, 9, 20, 15, 0, 0); // 台北 10/20 23:00
  assert.equal(ok(env.get({ action: 'getShop' })).groups.some((x) => x.id === id), false);
});

test('沒有取貨場次的團購：直接下單，備貨清單算全部，我的團購查得到', () => {
  const { env, call, ok, tofu } = setup();
  const id = ok(call('adminShopSaveGroup', { group: { name: '寄送團購', deadline: '2026-10-15 22:00', pickups: [], items: [{ id: tofu.id }] } })).id;
  const r = env.post({ action: 'shopOrder', groupId: id, name: '測試甲', source: '官網', pay: '轉帳', items: [{ id: tofu.id, qty: 2 }] });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  const d = ok(call('adminShopGroup', { id }));
  assert.equal(d.prep.length, 1);
  assert.equal(d.prep[0].pickup, null);
  assert.deepEqual(d.prep[0].items.map((x) => [x.name, x.qty]), [['手工豆腐', 2]]);
  const mine = ok(env.post({ action: 'shopMyOrders', name: '測試甲' })).orders;
  assert.ok(mine.some((o) => o.groupId === id && o.pickupId === ''));
});

test('成本：只有後台看得到；團購頁算總成本、毛利，沒填成本的商品列出來', () => {
  const { env, call, ok, tofu, jam, gid, order } = setup();
  ok(call('adminShopSaveProduct', { product: Object.assign({}, tofu, { cost: '35' }) }));
  assert.equal(call('adminShopSaveProduct', { product: Object.assign({}, jam, { cost: 'abc' }) }).error.code, 'VALIDATION');
  assert.equal(ok(call('adminShop', {})).products.find((p) => p.id === tofu.id).cost, 35);
  assert.equal(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 2 }, { id: jam.id, qty: 1 }] }).ok, true);
  const pub = JSON.stringify(ok(env.get({ action: 'getShop' })));
  assert.ok(!pub.includes('"cost"'), '大家看不到成本');
  const s = ok(call('adminShopGroup', { id: gid })).summary;
  assert.equal(s.total, 60 * 2 + 120);
  assert.equal(s.cost, 70);
  assert.equal(s.profit, 240 - 70);
  assert.deepEqual(s.costMissing, ['果醬']);
});

test('規格、多張照片：商品有口味，每個口味可以有自己的價格；限量、每人上限照商品加總；備貨分口味算', () => {
  const { env, call, ok, ids } = setup();
  const bad = call('adminShopSaveProduct', { product: { name: '冰淇淋', price: 25, options: { label: '口味', options: [{ name: '荔枝' }, { name: '荔枝' }] } } });
  assert.match(JSON.stringify(bad.error), /重複/);
  const ice = ok(call('adminShopSaveProduct', { product: { name: '冰淇淋', price: 25, unit: '杯', photo: 'F-a1', photos: ['F-a2', 'F-a3'],
    options: { label: '口味', options: [{ name: '荔枝', price: '' }, { name: '芒果', price: '30' }] } } })).product;
  assert.deepEqual(ice.photos, ['F-a1', 'F-a2', 'F-a3']);
  assert.deepEqual(ice.options, { label: '口味', options: [{ name: '荔枝', price: null, cost: null }, { name: '芒果', price: 30, cost: null }] }); // 成本只給後台
  const gid = ok(call('adminShopSaveGroup', { group: { name: '冰品團', deadline: '2026-10-15 22:00', pickups: [ids[0]], items: [{ id: ice.id, limit: '5', perPerson: '3' }] } })).id;
  const g = ok(env.get({ action: 'getShop' })).groups.find((x) => x.id === gid);
  assert.equal(g.items[0].photos.length, 3);
  assert.equal(g.items[0].options.label, '口味');
  assert.equal(JSON.stringify(g.items[0].options).includes('cost'), false, '大家看不到成本');
  const post = (body) => env.post(Object.assign({ action: 'shopOrder', groupId: gid, pickupId: ids[0], pay: '現場', source: '官網' }, body));
  assert.match(JSON.stringify(post({ name: '測試甲', items: [{ id: ice.id, qty: 1 }] }).error), /請選口味/);
  assert.match(JSON.stringify(post({ name: '測試甲', items: [{ id: ice.id, option: '荔枝', qty: 2 }, { id: ice.id, option: '芒果', qty: 2 }] }).error), /每人最多 3/);
  const r = ok(post({ name: '測試甲', items: [{ id: ice.id, option: '荔枝', qty: 1 }, { id: ice.id, option: '芒果', qty: 2 }] }));
  assert.equal(r.order.total, 25 + 60);
  assert.deepEqual(r.order.items.map((x) => [x.name, x.qty, x.price]), [['冰淇淋（荔枝）', 1, 25], ['冰淇淋（芒果）', 2, 30]]);
  const prep = ok(call('adminShopGroup', { id: gid })).prep[0].items;
  assert.deepEqual(prep.map((x) => [x.name, x.qty]), [['冰淇淋（芒果）', 2], ['冰淇淋（荔枝）', 1]]);
  // 限量 5：已經賣 3，剩 2
  assert.match(JSON.stringify(post({ name: '測試乙', items: [{ id: ice.id, option: '芒果', qty: 3 }] }).error), /只剩 2/);
});

test('購物車結帳（mode＝add）：已經有訂單就加進原本那張；我的訂單（all）列出全部', () => {
  const { env, call, ok, tofu, jam, gid, order } = setup();
  ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 1 }] }));
  const r = ok(order({ name: '測試甲', mode: 'add', items: [{ id: tofu.id, qty: 2 }, { id: jam.id, qty: 1 }] }));
  assert.equal(r.merged, true);
  assert.deepEqual(r.order.items.map((x) => [x.name, x.qty]), [['手工豆腐', 3], ['果醬', 1]]);
  const mine = ok(env.post({ action: 'shopMyOrders', name: '測試甲', all: true })).orders;
  assert.equal(mine.length, 1);
  // 已取貨的也在 all 裡面，不在預設裡
  ok(call('adminShopOrderSet', { orderId: mine[0].id, picked: true }));
  assert.equal(ok(env.post({ action: 'shopMyOrders', name: '測試甲', all: true })).orders.length, 1);
  assert.equal(ok(env.post({ action: 'shopMyOrders', name: '測試甲' })).orders.length, 0);
});

test('庫存：進貨更新價格、出貨、目前庫存；編號自動給、不能重複；一下單就自動售出（改單重記、取消還回去、取貨打勾不動）', () => {
  const { env, call, ok, tofu, jam, order } = setup();
  const st = () => ok(call('adminShopStock', {}));
  // 編號：前兩個商品自動 001、002
  assert.deepEqual(st().products.map((p) => p.code), ['001', '002']);
  assert.match(JSON.stringify(call('adminShopSaveProduct', { product: { name: '饅頭', price: 80, code: '001' } }).error), /編號「001」已經有/);
  assert.equal(ok(call('adminShopSaveProduct', { product: { name: '饅頭', price: 80 } })).product.code, '003');
  // 進貨：方式要選、數量要填
  const bad = JSON.stringify(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: '0', method: '偷來' }] }).error);
  assert.match(bad, /數量/);
  assert.match(bad, /進貨方式/);
  const r = ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: 10, cost: 30, price: 65, method: '買進', note: '第一批' }, { id: jam.id, qty: 3, method: '了願' }] }));
  assert.equal(r.count, 2);
  let s = st();
  assert.equal(s.products.find((p) => p.id === tofu.id).stock, 10);
  assert.equal(s.products.find((p) => p.id === tofu.id).price, 65, '進貨的售價變成商品價格');
  assert.equal(s.products.find((p) => p.id === tofu.id).cost, 30);
  // 出貨超過庫存：照記，提醒
  const out = ok(call('adminShopStockMove', { type: 'out', rows: [{ id: jam.id, qty: 5, method: '損壞' }] }));
  assert.match(out.warnings.join(), /庫存會變成 -2/);
  // 一下單 → 自動售出（2026/10/13 起）；取貨打勾不動庫存；改單重記；取消還回去
  const o = ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 2 }] })).order;
  s = st();
  assert.equal(s.products.find((p) => p.id === tofu.id).stock, 8);
  const auto = s.records.find((x) => x.orderId === o.id);
  assert.equal(auto.method, '售出');
  assert.equal(call('adminShopStockDelete', { id: auto.id }).error.code, 'FORBIDDEN');
  ok(call('adminShopOrderSet', { orderId: o.id, picked: true }));
  assert.equal(st().products.find((p) => p.id === tofu.id).stock, 8, '取貨打勾不動庫存');
  ok(call('adminShopOrderSet', { orderId: o.id, picked: false }));
  ok(order({ name: '測試甲', items: [{ id: tofu.id, qty: 3 }] }));
  assert.equal(st().products.find((p) => p.id === tofu.id).stock, 7, '改單照新的數量');
  assert.equal(st().records.filter((x) => x.orderId === o.id).length, 1, '不會重複記');
  ok(call('adminShopOrderSet', { orderId: o.id, cancel: true }));
  assert.equal(st().products.find((p) => p.id === tofu.id).stock, 10, '取消還回去');
  // 手動紀錄可以刪
  const manual = st().records.find((x) => x.method === '損壞');
  ok(call('adminShopStockDelete', { id: manual.id }));
  assert.equal(st().products.find((p) => p.id === jam.id).stock, 3);
  // 大家看不到庫存紀錄
  assert.equal(env.post({ action: 'adminShopStock' }).ok, false);
});

test('刪除商品：要先停用；還在開放中的團購裡不能刪；刪了以前的訂單不受影響', () => {
  const { env, call, ok, tofu, gid, order } = setup();
  const o = ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 1 }] })).order;
  assert.match(JSON.stringify(call('adminShopDeleteProduct', { id: tofu.id }).error), /先停用/);
  ok(call('adminShopSaveProduct', { product: Object.assign({}, tofu, { active: false }) }));
  assert.match(JSON.stringify(call('adminShopDeleteProduct', { id: tofu.id }).error), /還在賣/);
  const g = ok(call('adminShopGroup', { id: gid })).group;
  ok(call('adminShopSaveGroup', { group: { id: gid, name: g.name, deadline: g.deadline, pickups: g.pickupIds, items: g.itemSettings, payInfo: g.payInfo, status: '結束' } }));
  ok(call('adminShopDeleteProduct', { id: tofu.id }));
  assert.ok(!ok(call('adminShop', {})).products.some((p) => p.id === tofu.id));
  const mine = ok(env.post({ action: 'shopMyOrders', name: '測試甲', all: true })).orders.find((x) => x.id === o.id);
  assert.equal(mine.items[0].name, '手工豆腐', '以前的訂單照樣顯示');
});

test('匯入 Excel（民國日期、分類對照、重複跳過）＋進銷存報表（加權平均成本，和成本表單一樣）', () => {
  const { call, ok } = setup();
  const products = [{ code: 'A001', name: '肉骨茶-XX克' }, { code: 'B002', name: '柬埔寨_生腰果' }];
  const rows = [
    { date: '114/10/20', kind: '初存', code: 'A001', unit: '包', qty: '6', amount: '600' },
    { date: '114/10/20', kind: '初存', code: 'B002', unit: '包', qty: '5', amount: '750' },
    { date: '114/10/21', kind: '進貨', code: 'A001', unit: '包', qty: '3', amount: '350' },
    { date: '114/10/26', kind: '銷貨', code: 'A001', unit: '包', qty: '3', amount: '400' },
    { date: '114/10/26', kind: '其他：減', code: 'B002', qty: '1', amount: '150', note: '試吃' },
    { date: '114/10/26', kind: '', code: '', qty: '' } // 空白列：略過
  ];
  const r = ok(call('adminShopStockImport', { products, rows }));
  assert.equal(r.records, 5);
  assert.equal(r.created.length, 2);
  // 再匯一次：全部跳過
  const again = ok(call('adminShopStockImport', { products, rows }));
  assert.equal(again.records, 0);
  assert.equal(again.skipped.length, 5);
  const st = ok(call('adminShopStock', {}));
  const a001 = st.products.find((p) => p.code === 'A001');
  assert.equal(a001.stock, 6);
  assert.equal(a001.category, '國內食品');
  assert.equal(a001.price, 133, '售價用銷貨單價');
  assert.equal(st.products.find((p) => p.code === 'B002').category, '國外食品');
  // 報表（2025 整年）：A001 期初 6×100、進貨 3（350）、銷貨 3（售價 400）→ 平均成本 950/9＝105.56（不先四捨五入）
  const rep = ok(call('adminShopStockReport', { from: '2025-01-01', to: '2025-12-31' }));
  const x = rep.rows.find((y) => y.code === 'A001');
  assert.deepEqual([x.open.qty, x.open.amount, x.buy.qty, x.buy.amount], [6, 600, 3, 350]);
  assert.deepEqual([x.saleCost.price, x.saleCost.amount, x.sale.amount, x.end.qty, x.end.amount], [105.56, 316.67, 400, 6, 633.33]);
  // 每一列都對得起來：期初＋進貨＋其他加－其他減＝銷貨成本＋期末
  rep.rows.forEach((w) => assert.equal(Math.round((w.open.amount + w.buy.amount + w.add.amount - w.sub.amount) * 100), Math.round((w.saleCost.amount + w.end.amount) * 100), w.name));
  const y = rep.rows.find((z) => z.code === 'B002');
  assert.deepEqual([y.sub.qty, y.sub.amount, y.end.qty], [1, 150, 4]);
  assert.equal(rep.profit, 83.33); // 算到小數第二位
  // 期間從 10/26 開始：10/20、10/21 的變成期初
  const rep2 = ok(call('adminShopStockReport', { from: '2025-10-26', to: '2025-12-31' }));
  const x2 = rep2.rows.find((z) => z.code === 'A001');
  assert.deepEqual([x2.open.qty, x2.open.amount, x2.buy.qty], [9, 950, 0]);
  // 期間從 10/27 開始：之前賣掉 3 件（316.67），剩下 6 件＝633.33
  const x3 = ok(call('adminShopStockReport', { from: '2025-10-27', to: '2025-12-31' })).rows.find((z) => z.code === 'A001');
  assert.deepEqual([x3.open.qty, x3.open.amount], [6, 633.33]);
});

test('日期、金額、分類：補登以前的；填總金額自動算單價；折讓只填金額；編號照分類 A001', () => {
  const { call, ok, tofu } = setup();
  assert.equal(ok(call('adminShopSaveProduct', { product: { name: '咖哩粉', price: 230, category: '國外食品' } })).product.code, 'B001');
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, date: '2026-09-01', qty: 4, amount: 130, method: '買進' }] }));
  let rec = ok(call('adminShopStock', {})).records[0];
  assert.deepEqual([rec.date, rec.cost, rec.amount], ['2026-09-01', 33, 130]);
  assert.equal(call('adminShopStockMove', { type: 'out', rows: [{ id: tofu.id, qty: 0, method: '損壞' }] }).error.code, 'VALIDATION');
  ok(call('adminShopStockMove', { type: 'out', rows: [{ id: tofu.id, qty: 0, amount: 20, method: '折讓' }] }));
  rec = ok(call('adminShopStock', {})).records[0];
  assert.deepEqual([rec.method, rec.qty, rec.amount], ['折讓', 0, 20]);
  assert.equal(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, date: '2099-01-01', qty: 1, method: '買進' }] }).error.code, 'VALIDATION');
});

test('出攤銷售統計表：售前、預購（那場取貨的訂單）、現場、售後應有／實際（盤盈盤虧）；再存一次換掉上次的', () => {
  const { env, call, ok, ids, tofu, order } = setup();
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: 10, cost: 30, method: '買進' }] }));
  const o = ok(order({ name: '測試甲', source: '官網', pickupId: ids[0], items: [{ id: tofu.id, qty: 2 }] })).order;
  ok(call('adminShopOrderSet', { orderId: o.id, picked: true }));
  let s = ok(call('adminShopStall', { dutyId: ids[0] }));
  let row = s.rows.find((r) => r.id === tofu.id);
  assert.deepEqual([row.before, row.pre, row.onsite, row.expected, row.actual], [10, 2, 0, 8, null]);
  ok(call('adminShopStallSave', { dutyId: ids[0], rows: [{ id: tofu.id, onsite: 3, price: 60, actual: 4 }] }));
  s = ok(call('adminShopStall', { dutyId: ids[0] }));
  row = s.rows.find((r) => r.id === tofu.id);
  assert.deepEqual([row.onsite, row.revenue, row.expected, row.actual], [3, 120 + 180, 5, 4]);
  assert.equal(ok(call('adminShopStock', {})).products.find((p) => p.id === tofu.id).stock, 4);
  // 再存一次（現場改 2、實際 6）：上次的現場、盤虧被換掉
  ok(call('adminShopStallSave', { dutyId: ids[0], rows: [{ id: tofu.id, onsite: 2, price: 60, actual: 6 }] }));
  row = ok(call('adminShopStall', { dutyId: ids[0] })).rows.find((r) => r.id === tofu.id);
  assert.deepEqual([row.onsite, row.expected, row.actual], [2, 6, 6]);
  assert.equal(ok(call('adminShopStock', {})).products.find((p) => p.id === tofu.id).stock, 6);
  // 記帳：現場營業額記零用金的銷貨收入（再存一次是更新，不會變兩筆）
  const cash = ok(call('adminShopLedger', { year: 2026 })).accounts.find((a) => a.name === '零用金').entries.filter((e) => e.source.startsWith('S:'));
  assert.deepEqual(cash.map((e) => [e.date, e.category, e.amount]), [['2026-10-18', '銷貨收入', 120]]);
  assert.equal(env.post({ action: 'adminShopStall', dutyId: ids[0] }).ok, false);
});

test('記帳（115年簡易記帳表格）：期初、手動收支、移轉；自動記團購訂單、進貨；資產負債表平衡、損益表用進銷存的存貨', () => {
  const { env, call, ok, tofu, jam, order } = setup();
  const book = () => ok(call('adminShopLedger', { year: 2026 }));
  const acc = (L, n) => L.accounts.find((a) => a.name === n);
  ok(call('adminShopLedgerOpening', { year: 2026, balances: { 零用金: 1000, 銀行存款: 5000 } }));
  // 進貨（銀行付）→ 自動記進貨
  ok(call('adminShopStockMove', { type: 'in', pay: '銀行存款', rows: [{ id: tofu.id, qty: 10, cost: 30, method: '買進' }] }));
  // 訂單：取貨還沒付＝應收；付了＝零用金（應收那筆拿掉）
  const a = ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 2 }] })).order;
  ok(call('adminShopOrderSet', { orderId: a.id, picked: true }));
  let L = book();
  assert.equal(acc(L, '應收帳款').closing, 120);
  ok(call('adminShopOrderSet', { orderId: a.id, paid: true }));
  // 轉帳的訂單付了＝銀行
  const b = ok(order({ name: '王小明', source: '官網', items: [{ id: tofu.id, qty: 1 }], pay: '轉帳' })).order;
  ok(call('adminShopOrderSet', { orderId: b.id, paid: true }));
  // 手動：攤位費、佈施（舊類別算收入）；存提款
  assert.match(JSON.stringify(call('adminShopLedgerSave', { entry: { type: '支出', category: '', amount: 0 } }).error), /科目.*金額|金額.*科目/s);
  assert.equal(call('adminShopLedgerSave', { entry: { type: '收入', account: '應付帳款', category: '銷貨收入', amount: 10 } }).error.code, 'VALIDATION');
  const fee = ok(call('adminShopLedgerSave', { entry: { date: '2026-10-01', type: '支出', account: '零用金', category: '攤位費', amount: 300, note: '宏宗出攤' } })).entry;
  ok(call('adminShopLedgerSave', { entry: { date: '2026-10-01', type: '收入', category: '佈施', amount: 500 } })); // 沒選帳戶＝零用金
  ok(call('adminShopLedgerTransfer', { kind: '存提款', from: '零用金', to: '銀行存款', amount: 200, date: '2026-10-01' }));
  // 賒帳進貨→應付；之後用銀行付清
  ok(call('adminShopStockMove', { type: 'in', pay: '應付帳款', rows: [{ id: jam.id, qty: 2, amount: 200, method: '買進' }] }));
  assert.equal(acc(book(), '應付帳款').closing, 200);
  ok(call('adminShopLedgerTransfer', { kind: '付清應付', from: '銀行存款', amount: 200 }));
  L = book();
  assert.deepEqual(L.accounts.map((x) => [x.name, x.opening, x.closing]), [['零用金', 1000, 1120], ['銀行存款', 5000, 4760], ['應收帳款', 0, 0], ['應付帳款', 0, 0]]);
  // 損益表：收入 180＋佈施 500；進貨 500；期末存貨 8×30＋2×100＝440；銷貨成本 60；費用 300 → 損益 320
  assert.equal(L.is.incomeTotal, 680);
  // （一下單就扣：王小明那包也算賣掉）期末存貨 7×30＋2×100＝410、銷貨成本 90
  assert.deepEqual([L.is.openInv, L.is.purchases, L.is.closeInv, L.is.cogs, L.is.stockBuy], [0, 500, 410, 90, 500]);
  assert.equal(L.is.expenseTotal, 300);
  assert.equal(L.is.profit, 290);
  // 資產負債表：資產 1120＋4760＋440＝6320＝累積結餘 6000＋本期結餘 320
  assert.deepEqual([L.bs.assetTotal, L.bs.retained, L.bs.profit, L.bs.diff], [6290, 6000, 290, 0]);
  // 分類帳：照科目
  assert.deepEqual(L.ledger.map((g) => [g.subject, g.total]), [['銷貨收入', 180], ['佈施', 500], ['進貨', 500], ['攤位費', 300]]);
  // 自動記的不能刪、只能改帳戶；取消付款就拿掉
  const auto = acc(L, '銀行存款').entries.find((e) => e.source && e.category === '銷貨收入');
  assert.equal(call('adminShopLedgerDelete', { id: auto.id }).error.code, 'FORBIDDEN');
  ok(call('adminShopLedgerSave', { entry: { id: auto.id, account: '零用金', note: '其實收現金', amount: 9999 } }));
  L = book();
  assert.equal(acc(L, '零用金').entries.find((e) => e.id === auto.id).amount, 60, '自動記的金額不能改');
  ok(call('adminShopOrderSet', { orderId: b.id, paid: false }));
  assert.equal(acc(book(), '零用金').entries.some((e) => e.id === auto.id), false);
  // 移轉兩筆一起刪；手動的可以刪
  const tr = acc(L, '零用金').entries.find((e) => e.type === '移轉' && e.category === '存提款');
  ok(call('adminShopLedgerDelete', { id: tr.id }));
  assert.equal(book().accounts.flatMap((x) => x.entries).filter((e) => e.category === '存提款').length, 0);
  ok(call('adminShopLedgerDelete', { id: fee.id }));
  // 刪掉進貨紀錄，記帳的進貨跟著拿掉
  const rec = ok(call('adminShopStock', {})).records.find((r) => r.method === '買進' && r.name === '果醬');
  ok(call('adminShopStockDelete', { id: rec.id }));
  assert.equal(book().is.purchases, 300);
  // 隔年：期初自動接續
  assert.equal(acc(ok(call('adminShopLedger', { year: 2027 })), '零用金').opening, acc(book(), '零用金').closing);
  assert.ok(book().categoryOptions.支出.includes('飲品耗材'));
  assert.equal(env.post({ action: 'adminShopLedger' }).ok, false);
});

test('買多優惠：算法（貴的先算進優惠、混用幾段、比原價貴就不用）', () => {
  const { env } = setup();
  const best = env.fn('promoBest_');
  const t = [{ qty: 3, price: 100 }];
  assert.deepEqual(best([50, 50, 50, 50], t), { pay: 150, normal: 200, units: 3 });
  assert.deepEqual(best([50, 50], t), { pay: 100, normal: 100, units: 0 });
  assert.equal(best(Array(7).fill(50), [{ qty: 3, price: 100 }, { qty: 6, price: 190 }]).pay, 240); // 6 件 190＋1 件 50
  assert.equal(best([60, 50, 30, 30], t).pay, 130); // 60+50+30 算進優惠，剩 30
  assert.equal(best([20, 20, 20], t).pay, 60); // 優惠比原價貴：不用
});

test('買多優惠：一包 50 三包 100、不同口味混搭、不同商品任選；下單伺服器重算、分攤到品項、售出金額扣掉', () => {
  const { env, call, ok, tofu, jam, gid, order } = setup();
  const bag = ok(call('adminShopSaveProduct', { product: { name: '豆干', price: '50', unit: '包', options: { label: '口味', options: [{ name: '原味' }, { name: '辣味' }] } } })).product;
  const dry = ok(call('adminShopSaveProduct', { product: { name: '豆皮', price: '50', unit: '包' } })).product;
  const g = ok(call('adminShopGroup', { id: gid })).group;
  ok(call('adminShopSaveGroup', { group: { id: gid, name: g.name, deadline: g.deadline, pickups: g.pickupIds, payInfo: g.payInfo,
    items: g.itemSettings.concat([{ id: bag.id }, { id: dry.id }]) } }));
  // 檢查
  assert.equal(call('adminShopSavePromo', { promo: { productIds: [], tiers: [{ qty: 3, price: 100 }] } }).error.code, 'VALIDATION');
  assert.equal(call('adminShopSavePromo', { promo: { productIds: [bag.id], tiers: [{ qty: 1, price: 40 }] } }).error.code, 'VALIDATION');
  const p = ok(call('adminShopSavePromo', { promo: { productIds: [bag.id, dry.id], tiers: [{ qty: 3, price: 100 }] } })).promos;
  assert.equal(p[0].label, '任選 3 件 100 元');
  assert.match(JSON.stringify(call('adminShopSavePromo', { promo: { productIds: [dry.id], tiers: [{ qty: 2, price: 90 }] } }).error), /只能有一個優惠/);
  // 大家看得到這次的優惠
  const shop = ok(env.get({ action: 'getShop' })).groups[0];
  assert.deepEqual(shop.promos.map((x) => [x.name, x.productIds.length]), [['任選 3 件 100 元', 2]]);
  // 下單：原味 2＋辣味 1＋豆皮 1＋豆腐 1＝4 包優惠商品 → 100＋50；豆腐 60 不算
  const o = ok(order({ name: '王小明', source: '官方 LINE', items: [{ id: bag.id, option: '原味', qty: 2 }, { id: bag.id, option: '辣味', qty: 1 }, { id: dry.id, qty: 1 }, { id: tofu.id, qty: 1 }] })).order;
  assert.equal(o.total, 150 + 60);
  assert.deepEqual(o.discounts.map((d) => [d.name, d.discount]), [['任選 3 件 100 元', 50]]);
  assert.equal(o.items.reduce((n, it) => n + (it.discount || 0), 0), 50);
  // 取貨 → 售出金額加起來＝訂單金額
  ok(call('adminShopOrderSet', { orderId: o.id, picked: true }));
  const sold = env.sheets['庫存紀錄'].data.slice(1).filter((r) => r[3] === '售出');
  assert.equal(sold.reduce((n, r) => n + Number(r[13]), 0), 210);
  // 停用優惠就照原價
  ok(call('adminShopSavePromo', { promo: { id: p[0].id, productIds: [bag.id, dry.id], tiers: [{ qty: 3, price: 100 }], active: false } }));
  const o2 = ok(order({ name: '測試甲', source: '官方 LINE', items: [{ id: bag.id, option: '原味', qty: 3 }] })).order;
  assert.equal(o2.total, 150);
  assert.deepEqual(o2.discounts, []);
  ok(call('adminShopDeletePromo', { id: p[0].id }));
  assert.equal(ok(call('adminShop', {})).promos.length, 0);
  void jam;
});

test('植素園記帳 Google 試算表：系統記帳的列（帳戶增減、來源）、每年存貨、科目預設；後台拿得到網址', () => {
  const { env, call, ok, tofu, order } = setup();
  ok(call('adminShopStockMove', { type: 'in', pay: '銀行存款', rows: [{ id: tofu.id, qty: 10, cost: 30, method: '買進' }] }));
  const a = ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 2 }] })).order;
  ok(call('adminShopOrderSet', { orderId: a.id, picked: true, paid: true }));
  ok(call('adminShopLedgerSave', { entry: { date: '2026-09-30', type: '支出', category: '攤位費', amount: 300 } }));
  const rows = env.fn('readTable_')(env.fn('SHEETS').SHOP_LEDGER);
  const sys = env.fn('ledgerSheetSystemRows_')(rows);
  assert.deepEqual(sys.map((r) => [r[0], r[1], r[2], r[4], r[5]]), [
    ['2026-09-30', '零用金', '攤位費', -300, '後台記的'],
    ['2026-10-01', '銀行存款', '進貨', -300, '商品增加（進貨）'],
    ['2026-10-01', '零用金', '銷貨收入', 120, '團購訂單']
  ]);
  const stock = env.fn('ledgerSheetStockRows_')(env.fn('readTable_')(env.fn('SHEETS').SHOP_STOCK), env.fn('readTable_')(env.fn('SHEETS').SHOP_PRODUCTS), 2026, 2027);
  assert.deepEqual(stock, [[2026, 0, 300, 240, 0, 0], [2027, 240, 0, 240, 0, 0]]); // 後兩欄：其他加、其他減
  const subjects = env.fn('ledgerSheetSubjects_')(rows);
  assert.ok(subjects.some((s) => s[0] === '進貨' && s[1] === '成本'));
  assert.ok(subjects.some((s) => s[0] === '存提款' && s[1] === '移轉'));
  assert.equal(ok(call('adminShop', {})).ledgerUrl, '');
});

test('分規格的庫存：商品表單每個口味填售價、成本、數量（新增＝初存、修改＝盤盈盤虧）；進出貨選口味；改名跟著改；取貨照口味售出；報表、出攤分口味；修改進出紀錄', () => {
  const { env, call, ok, ids, order, gid } = setup();
  // 新增：價格空白＝第一個口味的；數量＝初存
  const snack = ok(call('adminShopSaveProduct', { product: { name: '鍋巴', unit: '包', options: { label: '口味', options: [
    { name: '甘梅', price: '130', cost: '90', stock: '10' }, { name: '芥末', price: '130', cost: '95', stock: '5' }] } } })).product;
  assert.equal(snack.price, 130);
  let st = ok(call('adminShopStock', {}));
  let p = st.products.find((x) => x.id === snack.id);
  assert.equal(p.stock, 15);
  assert.deepEqual(p.variants.map(({ option, stock }) => ({ option, stock })), [{ option: '甘梅', stock: 10 }, { option: '芥末', stock: 5 }]);
  assert.ok(st.records.filter((r) => r.productId === snack.id).every((r) => r.method === '初存'));
  // 進出貨要選口味
  assert.match(JSON.stringify(call('adminShopStockMove', { type: 'in', rows: [{ id: snack.id, qty: 3, method: '買進' }] }).error), /請選口味/);
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: snack.id, option: '芥末', qty: 5, cost: 85, method: '買進' }] }));
  // 修改：甘梅改名「梅子」、數量改 8（盤虧 2）
  ok(call('adminShopSaveProduct', { product: { id: snack.id, name: '鍋巴', unit: '包', options: { label: '口味', options: [
    { name: '梅子', was: '甘梅', price: '130', cost: '90', stock: '8' }, { name: '芥末', price: '135', cost: '85' }] } } }));
  st = ok(call('adminShopStock', {}));
  p = st.products.find((x) => x.id === snack.id);
  assert.deepEqual(p.variants.map(({ option, stock }) => ({ option, stock })), [{ option: '梅子', stock: 8 }, { option: '芥末', stock: 10 }]);
  assert.ok(st.records.some((r) => r.name === '鍋巴（梅子）' && r.method === '盤虧' && r.qty === 2));
  // 團購取貨：照口味售出
  const g = ok(call('adminShopGroup', { id: gid })).group;
  ok(call('adminShopSaveGroup', { group: { id: gid, name: g.name, deadline: g.deadline, pickups: g.pickupIds, payInfo: g.payInfo, items: g.itemSettings.concat([{ id: snack.id }]) } }));
  const o = ok(order({ name: '測試甲', source: '官網', items: [{ id: snack.id, option: '芥末', qty: 2 }] })).order;
  ok(call('adminShopOrderSet', { orderId: o.id, picked: true }));
  p = ok(call('adminShopStock', {})).products.find((x) => x.id === snack.id);
  assert.deepEqual(p.variants.map((v) => v.stock), [8, 8]);
  // 報表分口味一列
  const rep = ok(call('adminShopStockReport', { from: '2026-01-01', to: '2026-12-31' }));
  assert.deepEqual(rep.rows.filter((r) => r.id === snack.id).map((r) => [r.name, r.end.qty]), [['鍋巴（梅子）', 8], ['鍋巴（芥末）', 8]]);
  // 出攤：分口味一列，現場賣梅子 3
  const stall = ok(call('adminShopStall', { dutyId: ids[0] }));
  assert.deepEqual(stall.rows.filter((r) => r.id === snack.id).map((r) => [r.option, r.before, r.pre]), [['梅子', 8, 0], ['芥末', 10, 2]]);
  ok(call('adminShopStallSave', { dutyId: ids[0], rows: [{ id: snack.id, option: '梅子', onsite: 3 }] }));
  assert.equal(ok(call('adminShopStock', {})).products.find((x) => x.id === snack.id).variants[0].stock, 5);
  // 修改進出紀錄：買進 5 改成 6、換日期；訂單自動的不能改
  st = ok(call('adminShopStock', {}));
  const buy = st.records.find((r) => r.productId === snack.id && r.method === '買進');
  assert.equal(call('adminShopStockUpdate', { id: buy.id, record: { qty: 0, method: '買進' } }).error.code, 'VALIDATION');
  const u = ok(call('adminShopStockUpdate', { id: buy.id, record: { date: '2026-09-30', option: '芥末', qty: 6, method: '買進', cost: 85, note: '多一包' } })).record;
  assert.deepEqual([u.date, u.qty, u.amount, u.note], ['2026-09-30', 6, 510, '多一包']);
  assert.equal(ok(call('adminShopStock', {})).products.find((x) => x.id === snack.id).variants[1].stock, 9);
  const auto = ok(call('adminShopStock', {})).records.find((r) => r.orderId);
  assert.equal(call('adminShopStockUpdate', { id: auto.id, record: { qty: 1 } }).error.code, 'FORBIDDEN');
  assert.equal(env.post({ action: 'adminShopStockUpdate', id: buy.id }).ok, false);
});

test('商品減少（售出）可以套用買多優惠：照件數算、分攤到每一列；不勾就照原價', () => {
  const { call, ok } = setup();
  const bag = ok(call('adminShopSaveProduct', { product: { name: '豆干', price: '50', cost: '30', stock: '20' } })).product;
  const dry = ok(call('adminShopSaveProduct', { product: { name: '豆皮', price: '50', cost: '30', stock: '20' } })).product;
  ok(call('adminShopSavePromo', { promo: { productIds: [bag.id, dry.id], tiers: [{ qty: 3, price: 100 }] } }));
  assert.equal(ok(call('adminShopStock', {})).promos.length, 1);
  const r = ok(call('adminShopStockMove', { type: 'out', promo: true, rows: [{ id: bag.id, qty: 2, method: '售出' }, { id: dry.id, qty: 2, method: '售出' }] }));
  assert.deepEqual([r.promo.discount, r.promo.names], [50, ['任選 3 件 100 元']]);
  const sold = ok(call('adminShopStock', {})).records.filter((x) => x.method === '售出');
  assert.equal(sold.reduce((n, x) => n + x.amount, 0), 150, '4 包：100＋50');
  ok(call('adminShopStockMove', { type: 'out', rows: [{ id: bag.id, qty: 3, method: '售出' }] }));
  assert.equal(ok(call('adminShopStock', {})).records.find((x) => x.method === '售出' && x.qty === 3).amount, 150, '沒勾＝原價');
});

test('限量照庫存：能賣的＝庫存－還沒取貨的訂單，每個口味分開算；改單不算自己那張；取貨後照樣', () => {
  const { env, call, ok, gid, order } = setup();
  const snack = ok(call('adminShopSaveProduct', { product: { name: '鍋巴', unit: '包', options: { label: '口味', options: [{ name: '甘梅', price: '130', stock: '3' }, { name: '芥末', price: '130', stock: '1' }] } } })).product;
  const g = ok(call('adminShopGroup', { id: gid })).group;
  ok(call('adminShopSaveGroup', { group: { id: gid, name: g.name, deadline: g.deadline, pickups: g.pickupIds, payInfo: g.payInfo, items: g.itemSettings.concat([{ id: snack.id, limit: 'stock' }]) } }));
  const item = () => ok(env.get({ action: 'getShop' })).groups[0].items.find((x) => x.id === snack.id);
  assert.deepEqual([item().stockMode, item().left, item().options.options.map((o) => o.left)], [true, 4, [3, 1]]);
  assert.match(JSON.stringify(order({ name: '王小明', source: '官網', items: [{ id: snack.id, option: '芥末', qty: 2 }] }).error), /只剩 1/);
  const a = ok(order({ name: '王小明', source: '官網', items: [{ id: snack.id, option: '芥末', qty: 1 }, { id: snack.id, option: '甘梅', qty: 2 }] })).order;
  assert.deepEqual(item().options.options.map((o) => o.left), [1, 0]);
  assert.match(JSON.stringify(order({ name: '測試甲', source: '官網', items: [{ id: snack.id, option: '芥末', qty: 1 }] }).error), /賣完/);
  // 改單：自己那張的不算（甘梅 2 → 3 可以）
  ok(order({ name: '王小明', items: [{ id: snack.id, option: '芥末', qty: 1 }, { id: snack.id, option: '甘梅', qty: 3 }] }));
  assert.deepEqual(item().options.options.map((o) => o.left), [0, 0]);
  // 取貨：庫存扣掉、預留也拿掉，能賣的不變；取消訂單就還回來
  ok(call('adminShopOrderSet', { orderId: a.id, picked: true }));
  assert.equal(item().left, 0);
  ok(call('adminShopOrderSet', { orderId: a.id, picked: false }));
  ok(call('adminShopOrderSet', { orderId: a.id, cancel: true }));
  assert.equal(item().left, 4);
  // 開團存檔：限量照庫存存成 stock
  assert.equal(ok(call('adminShopGroup', { id: gid })).group.itemSettings.find((x) => x.id === snack.id).limit, 'stock');
});

test('同一個人付款方式不同就分成兩張：付現的加進付現那張、轉帳另外一張；每人最多兩張加起來算；我的訂單改數量指定哪一張', () => {
  const { env, ok, tofu, jam, order } = setup();
  const add = (body) => order(Object.assign({ name: '王小明', mode: 'add' }, body));
  const a = ok(add({ source: '官網', items: [{ id: tofu.id, qty: 1 }], pay: '現場' }));
  const b = ok(add({ items: [{ id: tofu.id, qty: 2 }], pay: '轉帳', last5: '12345' }));
  assert.notEqual(b.order.id, a.order.id, '轉帳另外一張');
  assert.equal(b.merged, false);
  const c = ok(add({ items: [{ id: tofu.id, qty: 1 }], pay: '現場' }));
  assert.equal(c.order.id, a.order.id, '付現的加進付現那張');
  assert.equal(c.order.items[0].qty, 2);
  const mine = ok(env.post({ action: 'shopMyOrders', name: '王小明', all: true })).orders;
  assert.deepEqual(mine.map((o) => o.pay).sort(), ['現場', '轉帳']);
  assert.equal(mine.find((o) => o.pay === '轉帳').total, 120);
  // 每人最多 2 罐果醬：付現 1＋轉帳 2 就超過
  ok(add({ items: [{ id: jam.id, qty: 1 }], pay: '現場' }));
  assert.match(JSON.stringify(add({ items: [{ id: jam.id, qty: 2 }], pay: '轉帳' }).error), /每人最多 2.*另一張訂單已經有 1/);
  // 我的訂單改數量：指定轉帳那張
  const r = ok(order({ name: '王小明', orderId: b.order.id, items: [{ id: tofu.id, qty: 3 }], pay: '轉帳' }));
  assert.equal(r.order.id, b.order.id);
  assert.equal(r.order.total, 180);
  assert.equal(order({ name: '測試甲', source: '官網', orderId: b.order.id, items: [{ id: tofu.id, qty: 1 }], pay: '轉帳' }).error.code, 'NOT_FOUND', '別人的不能改');
});

test('一下單就從庫存扣；以前（取貨才扣）還沒記的訂單：可賣先扣掉，打開庫存頁補記一次', () => {
  const { env, call, ok, tofu, order } = setup();
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: 10, cost: 30, method: '買進' }] }));
  const a = ok(order({ name: '王小明', source: '官網', items: [{ id: tofu.id, qty: 3 }] })).order;
  // 模擬以前的訂單：售出紀錄還沒記
  const sh = env.sheets['庫存紀錄'];
  const col = sh.data[0].indexOf('訂單ID');
  for (let i = sh.data.length - 1; i > 0; i--) if (sh.data[i][col] === a.id) sh.data.splice(i, 1);
  assert.equal(sh.data.filter((r) => r[col] === a.id).length, 0);
  env.fn('PropertiesService').getScriptProperties().deleteProperty('STOCK_AT_ORDER');
  env.fn('invalidateAllTables_')();
  assert.equal(env.fn('shopStockAvail_')('')[tofu.id], 7, '可賣：以前的訂單先扣掉');
  const p = ok(call('adminShopStock', {})).products.find((x) => x.id === tofu.id);
  assert.deepEqual([p.stock, p.reserved], [7, 0], '打開庫存頁就補記');
  assert.equal(ok(call('adminShopStock', {})).records.filter((x) => x.orderId === a.id).length, 1, '補記一次就好');
});

test('訂單已確認、已取貨、已付款三個分開記；確認後大家不能改、不能取消，新的東西另外開一張；末五碼還可以補', () => {
  const { env, call, ok, tofu, order } = setup();
  const a = ok(order({ name: '王小明', source: '官網', items: [{ id: tofu.id, qty: 1 }], pay: '轉帳' })).order;
  ok(call('adminShopOrderSet', { orderId: a.id, confirmed: true }));
  let o = ok(env.post({ action: 'shopMyOrders', name: '王小明', all: true })).orders[0];
  assert.deepEqual([o.confirmed, o.picked, o.paid], [true, false, false]);
  assert.match(JSON.stringify(order({ name: '王小明', orderId: a.id, items: [{ id: tofu.id, qty: 2 }], pay: '轉帳' }).error), /已經確認/);
  assert.equal(env.post({ action: 'shopCancel', orderId: a.id, name: '王小明' }).error.code, 'FORBIDDEN');
  ok(env.post({ action: 'shopSetLast5', orderId: a.id, name: '王小明', last5: '12345' }));
  const b = ok(order({ name: '王小明', mode: 'add', items: [{ id: tofu.id, qty: 1 }], pay: '轉帳' })).order;
  assert.notEqual(b.id, a.id, '確認過的不再加東西進去');
  ok(call('adminShopOrderSet', { orderId: a.id, picked: true, paid: true }));
  o = ok(env.post({ action: 'shopMyOrders', name: '王小明', all: true })).orders.find((x) => x.id === a.id);
  assert.deepEqual([o.confirmed, o.picked, o.paid, o.last5], [true, true, true, '12345']);
  const logs = env.sheets['操作紀錄'].data.map((r) => r.join('|'));
  assert.ok(logs.some((l) => l.includes('訂單已確認')));
});

test('盤點：列出帳上數量、填實際的，差的記盤盈盤虧（平均成本）；可以先存一半再補；同一天再存是換掉', () => {
  const { env, call, ok, tofu, jam } = setup();
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: 10, cost: 30, method: '買進' }, { id: jam.id, qty: 5, cost: 80, method: '買進' }] }));
  let c = ok(call('adminShopStockCount', { date: '2026-10-01' }));
  assert.deepEqual(c.rows.map((r) => [r.name, r.book, r.actual, r.cost]), [['手工豆腐', 10, null, 30], ['果醬', 5, null, 80]]);
  assert.equal(call('adminShopStockCountSave', { date: '2026-10-01', rows: [{ id: tofu.id, actual: '' }] }).error.code, 'VALIDATION');
  // 先點豆腐：只有 8 個（盤虧 2）
  c = ok(call('adminShopStockCountSave', { date: '2026-10-01', rows: [{ id: tofu.id, option: '', actual: '8' }] }));
  assert.deepEqual(c.rows.map((r) => [r.book, r.actual]), [[10, 8], [5, null]]);
  assert.equal(c.counted, 1);
  // 再存一次：豆腐其實 9、果醬 5（沒差）
  c = ok(call('adminShopStockCountSave', { date: '2026-10-01', rows: [{ id: tofu.id, actual: 9 }, { id: jam.id, actual: 5 }] }));
  assert.deepEqual(c.rows.map((r) => [r.book, r.actual]), [[10, 9], [5, 5]]);
  const recs = ok(call('adminShopStock', {})).records.filter((r) => r.note === '盤點');
  assert.deepEqual(recs.map((r) => [r.method, r.qty, r.amount]).sort(), [['盤盈', 0, 0], ['盤虧', 1, 30]]);
  assert.equal(ok(call('adminShopStock', {})).products.find((p) => p.id === tofu.id).stock, 9);
  assert.equal(env.post({ action: 'adminShopStockCount', date: '2026-10-01' }).ok, false);
});

test('年度結帳：對帳檢查（還沒付款、確認、取貨的訂單、庫存負的、盤點）；結帳鎖住後那一年的進出貨、訂單不能動，今年的可以', () => {
  const { env, call, ok, tofu, order } = setup();
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: 1, cost: 30, method: '買進', date: '2026-09-01' }] }));
  const a = ok(order({ name: '王小明', source: '官網', items: [{ id: tofu.id, qty: 2 }] })).order;
  let c = env.fn('yearCloseChecks_')(2026);
  assert.deepEqual([c.unpaid.count, c.unpaid.amount, c.unconfirmed.count, c.unpicked.count], [1, 120, 1, 1]);
  assert.deepEqual(c.negative, [{ name: '手工豆腐', qty: -1 }]);
  assert.equal(c.count.yearEnd, false);
  // 結帳鎖到 2025 年底：2026 照常；鎖到 2026：擋下
  env.fn('PropertiesService').getScriptProperties().setProperty('LEDGER_LOCKED_UNTIL', '2025-12-31');
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: 5, cost: 30, method: '買進', date: '2026-09-02' }] }));
  assert.equal(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: 5, cost: 30, method: '買進', date: '2025-12-31' }] }).error.code, 'LOCKED_YEAR');
  env.fn('PropertiesService').getScriptProperties().setProperty('LEDGER_LOCKED_UNTIL', '2026-12-31');
  assert.match(JSON.stringify(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: 1, method: '買進' }] }).error), /115 年已經結帳/);
  assert.equal(call('adminShopOrderSet', { orderId: a.id, cancel: true }).error.code, 'LOCKED_YEAR');
  assert.equal(call('adminShopOrderSet', { orderId: a.id, paid: true }).error.code, 'LOCKED_YEAR');
  assert.equal(env.post({ action: 'shopCancel', orderId: a.id, name: '王小明' }).error.code, 'LOCKED_YEAR');
  ok(call('adminShopOrderSet', { orderId: a.id, confirmed: true })); // 確認、備註可以
  const rec = ok(call('adminShopStock', {})).records.find((r) => r.method === '買進');
  assert.equal(call('adminShopStockDelete', { id: rec.id }).error.code, 'LOCKED_YEAR');
  assert.equal(call('adminShopStockCountSave', { date: '2026-10-01', rows: [{ id: tofu.id, actual: 3 }] }).error.code, 'LOCKED_YEAR');
});

test('初存改成買進：同一天合成一筆進貨記帳、庫存不變；已經改過的、出貨的不動', () => {
  const { call, ok, tofu, jam } = setup();
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: 10, cost: 30, method: '初存' }, { id: jam.id, qty: 4, cost: 90, method: '初存' }] }));
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: jam.id, qty: 2, cost: 90, method: '了願' }] }));
  const recs = () => ok(call('adminShopStock', {})).records;
  const first = recs().filter((r) => r.method === '初存').map((r) => r.id);
  assert.equal(first.length, 2);
  assert.match(JSON.stringify(call('adminShopStockToBuy', { ids: first }).error), /錢怎麼付/);
  const res = ok(call('adminShopStockToBuy', { ids: first.concat(recs().find((r) => r.method === '了願').id), pay: '銀行存款' }));
  assert.equal(res.count, 2, '了願的不會被改');
  assert.equal(res.amount, 300 + 360);
  assert.equal(res.days, 1);
  assert.equal(recs().filter((r) => r.method === '買進').length, 2);
  assert.equal(ok(call('adminShopStock', {})).products.find((p) => p.id === tofu.id).stock, 10, '庫存不變');
  const bank = ok(call('adminShopLedger', { year: 2026 })).accounts.find((a) => a.name === '銀行存款').entries.filter((e) => e.category === '進貨');
  assert.equal(bank.length, 1);
  assert.equal(bank[0].amount, 660);
  // 改過一次就不能再改
  assert.equal(call('adminShopStockToBuy', { ids: first, pay: '零用金' }).error.code, 'NOT_FOUND');
});

test('轉帳對帳：分欄帳號下單後才看得到、通知小編填匯款日期＋末五碼、對帳 OK＝已付款＋已確認並推播、對不到清掉', () => {
  const { env, call, ok, gid, ids, tofu, order } = setup();
  env.fn('ensurePushKeys_')();
  const g = ok(call('adminShopGroup', { id: gid })).group;
  const save = (bank) => call('adminShopSaveGroup', { group: { id: gid, name: g.name, description: g.description, deadline: g.deadline, pickups: ids, payInfo: '轉好請通知', items: g.itemSettings, bank } });
  assert.match(JSON.stringify(save({ bank: '測試銀行', account: '12ab' }).error), /銀行帳號請填數字/);
  ok(save({ bank: '測試銀行', branch: '測試分行', account: '000-1234567', holder: '測試帳戶' }));
  assert.deepEqual(ok(call('adminShopGroup', { id: gid })).group.bank, { bank: '測試銀行', branch: '測試分行', account: '000-1234567', holder: '測試帳戶' });
  const pub = ok(env.get({ action: 'getShop' })).groups[0];
  assert.equal(pub.bank, undefined, '下單前看不到帳號');
  const o = ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 2 }], pay: '轉帳' })).order;
  assert.equal(o.bank.account, '000-1234567');

  // 手機提醒填了我是誰＝測試甲
  const EP = 'https://fcm.googleapis.com/fcm/send/buyer-device-01';
  env.post({ action: 'pushSubscribe', endpoint: EP });
  env.post({ action: 'pushSetName', endpoint: EP, name: '測試甲' });
  env.fn('takePendingPush_')();

  assert.equal(env.post({ action: 'shopSetLast5', orderId: o.id, name: '測試甲', last5: '54321', date: '2026-12-01' }).error.code, 'VALIDATION', '不能是以後的日子');
  const set = ok(env.post({ action: 'shopSetLast5', orderId: o.id, name: '測試甲', last5: '54321', date: '2026-09-30' }));
  assert.equal(set.date, '2026-09-30');
  let mine = ok(env.post({ action: 'shopMyOrders', name: '測試甲' })).orders[0];
  assert.equal(mine.transferDate, '2026-09-30');
  assert.equal(mine.paid, false);

  // 對不到：清掉、推播
  const bad = ok(call('adminShopReconcile', { orderId: o.id, ok: false }));
  assert.equal(bad.pushed, 1);
  assert.deepEqual(env.fn('takePendingPush_')(), [EP]);
  assert.match(env.get({ action: 'pushSummary', id: env.fn('pushIdOf_')(EP) }).data.message.title, /對不到/);
  mine = ok(env.post({ action: 'shopMyOrders', name: '測試甲' })).orders[0];
  assert.equal(mine.last5, '');
  assert.equal(mine.transferDate, '');

  // 再填一次，對帳 OK
  ok(env.post({ action: 'shopSetLast5', orderId: o.id, name: '測試甲', last5: '54321' }));
  const good = ok(call('adminShopReconcile', { orderId: o.id, ok: true }));
  assert.equal(good.order.paid, true);
  assert.equal(good.order.confirmed, true);
  assert.deepEqual(env.fn('takePendingPush_')(), [EP]);
  const msg = env.get({ action: 'pushSummary', id: env.fn('pushIdOf_')(EP) }).data.message;
  assert.match(msg.title, /付款確認/);
  assert.equal(env.post({ action: 'shopSetLast5', orderId: o.id, name: '測試甲', last5: '11111' }).error.code, 'FORBIDDEN', '對好帳就不用再填');
  const bank = ok(call('adminShopLedger', { year: 2026 })).accounts.find((a) => a.name === '銀行存款').entries.filter((e) => e.category === '銷貨收入');
  assert.equal(bank.length, 1, '記帳自動記銷貨收入');
});

test('團購網頁（植素園happy購）：行事曆下單的團都列；客人填名字＋手機，不加進成員；和行事曆同名的人分開；後台看得到手機、大家的 API 不回傳', () => {
  const { env, call, ok, gid, ids, tofu, order } = setup();
  assert.equal(ok(env.get({ action: 'getShop', web: '1' })).groups.length, 1, '2026/11/4 起不用勾，行事曆下單的團都列（規格 0.6.3）');
  const g = ok(call('adminShopGroup', { id: gid })).group;
  ok(call('adminShopSaveGroup', { group: { id: gid, name: g.name, description: g.description, deadline: g.deadline, pickups: ids, payInfo: g.payInfo, items: g.itemSettings, web: true } }));
  assert.equal(ok(env.get({ action: 'getShop', web: '1' })).groups[0].web, true);
  assert.equal(ok(env.get({ action: 'getShop' })).groups.length, 1, '行事曆照舊列');
  const members = env.sheets['成員'].data.length;
  assert.equal(order({ name: '王小明', phone: '12345', items: [{ id: tofu.id, qty: 1 }] }).error.code, 'VALIDATION', '手機格式');
  const w = ok(order({ name: '王小明', phone: '0912-345-678', items: [{ id: tofu.id, qty: 2 }], pay: '轉帳' })).order;
  assert.equal(w.web, true);
  assert.equal(JSON.stringify(w).includes('0912345678'), false, '不回傳手機');
  assert.equal(env.sheets['成員'].data.length, members, '不加進成員');
  // 行事曆同名的人：另外一張，彼此看不到
  const c = ok(order({ name: '王小明', source: '官網', items: [{ id: tofu.id, qty: 1 }] })).order;
  assert.notEqual(c.id, w.id);
  assert.deepEqual(ok(env.post({ action: 'shopMyOrders', name: '王小明', all: true })).orders.map((o) => o.id), [c.id]);
  assert.deepEqual(ok(env.post({ action: 'shopMyOrders', name: '王小明', phone: '0912345678', all: true })).orders.map((o) => o.id), [w.id]);
  assert.equal(ok(env.post({ action: 'shopMyOrders', name: '王小明', phone: '0911111111', all: true })).orders.length, 0, '手機不對查不到');
  assert.equal(env.post({ action: 'shopCancel', orderId: w.id, name: '王小明' }).error.code, 'FORBIDDEN', '行事曆的人動不到');
  assert.equal(env.post({ action: 'shopSetLast5', orderId: w.id, name: '王小明', phone: '0911111111', last5: '12345' }).error.code, 'FORBIDDEN');
  ok(env.post({ action: 'shopSetLast5', orderId: w.id, name: '王小明', phone: '0912345678', last5: '12345' }));
  // 同一個客人再下單＝加進原本那張
  const w2 = ok(order({ name: '王小明', phone: '0912345678', mode: 'add', items: [{ id: tofu.id, qty: 1 }], pay: '轉帳' }));
  assert.equal(w2.order.id, w.id);
  assert.equal(w2.order.items[0].qty, 3);
  // 後台：標 web、看得到手機（2026/11/3 使用者決定）；大家的 API 看不到；對帳不推播
  const adm = ok(call('adminShopGroup', { id: gid }));
  assert.equal(adm.orders.find((o) => o.id === w.id).web, true);
  assert.equal(adm.orders.find((o) => o.id === w.id).phone, '0912345678');
  assert.equal(JSON.stringify(ok(env.post({ action: 'shopMyOrders', name: '王小明', phone: '0912345678', all: true }))).includes('"phone"'), false);
  assert.equal(JSON.stringify(ok(env.get({ action: 'getShop', web: '1' }))).includes('0912345678'), false);
  assert.equal(ok(call('adminShopReconcile', { orderId: w.id, ok: true })).pushed, 0);
  // 取消
  assert.equal(env.post({ action: 'shopCancel', orderId: w.id, name: '王小明', phone: '0912345678' }).error.code, 'FORBIDDEN', '對好帳（已確認）就不能自己取消');
});

test('⭐ 首推：存在商品設定、排最前面，後台修改帶得出來', () => {
  const { env, call, ok, tofu, jam, gid } = setup();
  const g0 = ok(env.get({ action: 'getShop' })).groups[0];
  assert.deepEqual(g0.items.map((x) => [x.id, x.featured]), [[tofu.id, false], [jam.id, false]]);
  ok(call('adminShopSaveGroup', { group: {
    id: gid, name: '十月植素園團購', deadline: '2026-10-15 22:00', pickups: [],
    items: [{ id: tofu.id, price: '', limit: '', perPerson: '' }, { id: jam.id, price: '120', limit: '5', perPerson: '2', featured: true }]
  } }));
  const g = ok(env.get({ action: 'getShop' })).groups[0];
  assert.deepEqual(g.items.map((x) => [x.id, x.featured]), [[jam.id, true], [tofu.id, false]]);
  const a = ok(call('adminShop', {})).groups.find((x) => x.id === gid);
  assert.ok(a, '後台有這團');
  const d = ok(call('adminShopGroup', { id: gid }));
  assert.equal(d.group.itemSettings.find((x) => x.id === jam.id).featured, true);
  assert.equal(d.group.itemSettings.find((x) => x.id === tofu.id).featured, undefined);
});

test('領貨方式：出攤、自取、配送；電話、地址只給後台；備貨清單分區', () => {
  const { env, call, ok, gid, ids, tofu, jam, order } = setup();
  const g = ok(call('adminShopGroup', { id: gid })).group;
  const save = (extra) => call('adminShopSaveGroup', { group: Object.assign({ id: gid, name: g.name, deadline: g.deadline, pickups: ids, payInfo: g.payInfo, items: g.itemSettings }, extra) });
  assert.equal(save({ methods: [] }).error.code, 'VALIDATION', '至少一種');
  assert.equal(save({ methods: ['自取'], spots: [] }).error.code, 'VALIDATION', '自取要有地點');
  ok(save({ methods: ['出攤', '自取', '配送'], spots: [{ name: '竹北', address: '測試市測試路1號', note: '晚上六點後' }, { name: '新竹', address: '測試市測試街2號', note: '晚上六點後' }], deliveryNote: '小編會再聯絡' }));
  const pub = ok(env.get({ action: 'getShop' })).groups[0];
  assert.deepEqual(pub.methods, ['出攤', '自取', '配送']);
  assert.deepEqual(pub.spots.map((s) => s.name), ['竹北', '新竹']);
  assert.equal(pub.deliveryNote, '小編會再聯絡');
  assert.equal(ok(call('adminShop', {})).lastSpots.length, 2, '開新團帶上一次的自取地點');
  // 自取：要選地點、要電話
  assert.equal(order({ name: '測試甲', source: '官網', method: '自取', spot: '台北', items: [{ id: tofu.id, qty: 1 }] }).error.code, 'VALIDATION');
  assert.equal(order({ name: '測試甲', source: '官網', method: '自取', spot: '竹北', items: [{ id: tofu.id, qty: 1 }] }).error.code, 'VALIDATION', '沒電話');
  const a = ok(order({ name: '測試甲', source: '官網', method: '自取', spot: '竹北', tel: '0912000111', pickupId: '', items: [{ id: tofu.id, qty: 1 }] })).order;
  assert.equal(a.method, '自取');
  assert.equal(a.spotInfo.address, '測試市測試路1號');
  assert.equal(a.pickupId, '');
  assert.equal(a.phone, undefined, '大家的 API 不回傳電話');
  // 配送：要地址；不回傳地址
  assert.equal(order({ name: '測試乙', source: '官網', method: '配送', tel: '0912000222', items: [{ id: jam.id, qty: 1 }] }).error.code, 'VALIDATION', '沒地址');
  const b = ok(order({ name: '測試乙', source: '官網', method: '配送', tel: '0912000222', address: '測試市幸福路 99 號', deliveryTime: '平日晚上', items: [{ id: jam.id, qty: 1 }], pay: '轉帳' })).order;
  assert.equal(b.deliveryTime, '平日晚上');
  assert.equal(JSON.stringify(b).includes('幸福路'), false);
  // 出攤（舊的下法沒帶 method 也可以）
  const c = ok(order({ name: '測試丙', source: '官網', items: [{ id: tofu.id, qty: 2 }] })).order;
  assert.equal(c.method, '出攤');
  // 同一個人換領貨方式＝另外一張
  const a2 = ok(order({ name: '測試甲', method: '配送', tel: '0912000111', address: '測試市幸福路 1 號', mode: 'add', items: [{ id: tofu.id, qty: 1 }] })).order;
  assert.notEqual(a2.id, a.id);
  // 後台：電話、地址看得到；備貨清單分區
  const adm = ok(call('adminShopGroup', { id: gid }));
  const bo = adm.orders.find((o) => o.id === b.id);
  assert.deepEqual([bo.phone, bo.address], ['0912000222', '測試市幸福路 99 號']);
  assert.deepEqual(adm.prep.map((p) => [p.label || p.pickup.date, p.orders]), [['2026-10-18', 1], ['2026-10-25', 0], ['🏠 自取：竹北', 1], ['🚚 配送', 2]]);
  // 大家的 getShop、我的訂單都沒有電話地址
  const mineStr = JSON.stringify(ok(env.post({ action: 'shopMyOrders', name: '測試乙', all: true })));
  assert.equal(/0912000222|幸福路/.test(mineStr), false);
});

test('自取日期：每個地點各自設，要選其中一天；備貨清單依地點＋日期分區', () => {
  const { call, ok, gid, ids, tofu, order } = setup();
  const g = ok(call('adminShopGroup', { id: gid })).group;
  ok(call('adminShopSaveGroup', { group: { id: gid, name: g.name, deadline: g.deadline, pickups: ids, payInfo: g.payInfo, items: g.itemSettings, methods: ['自取'],
    spots: [{ name: '竹北', address: '測試市測試路1號', note: '晚上六點後', dates: ['2099-01-09', '2099-01-02', '2099-01-02', 'x'] }, { name: '新竹', address: '測試市測試街2號', note: '' }] } }));
  const view = ok(call('adminShopGroup', { id: gid })).group;
  assert.deepEqual(view.spots.map((s) => s.dates), [['2099-01-02', '2099-01-09'], []], '日期排好、去重複');
  const base = { source: '官網', method: '自取', tel: '0912000111', items: [{ id: tofu.id, qty: 1 }] };
  assert.equal(order(Object.assign({ name: '測試甲', spot: '竹北' }, base)).error.code, 'VALIDATION', '沒選日期');
  assert.equal(order(Object.assign({ name: '測試甲', spot: '竹北', spotDate: '2099-01-03' }, base)).error.code, 'VALIDATION', '不在清單');
  const a = ok(order(Object.assign({ name: '測試甲', spot: '竹北', spotDate: '2099-01-09' }, base))).order;
  assert.equal(a.spotDate, '2099-01-09');
  const b = ok(order(Object.assign({ name: '測試乙', spot: '新竹', spotDate: '2099-01-09' }, base))).order;
  assert.equal(b.spotDate, '', '沒設日期的地點不存日期');
  // 同一個人換一天＝另外一張；同一天＝加進去
  const a2 = ok(order(Object.assign({ name: '測試甲', spot: '竹北', spotDate: '2099-01-02', mode: 'add' }, base))).order;
  assert.notEqual(a2.id, a.id);
  const a3 = ok(order(Object.assign({ name: '測試甲', spot: '竹北', spotDate: '2099-01-02', mode: 'add' }, base)));
  assert.equal(a3.order.id, a2.id);
  const adm = ok(call('adminShopGroup', { id: gid }));
  assert.deepEqual(adm.prep.map((p) => [p.key, p.label, p.orders]), [
    ['spot:竹北|2099-01-02', '🏠 自取：竹北 1/2', 1], ['spot:竹北|2099-01-09', '🏠 自取：竹北 1/9', 1], ['spot:新竹', '🏠 自取：新竹', 1]]);
});

test('LINE Pay：可以選，沒有末五碼', () => {
  const { ok, tofu, order } = setup();
  const o = ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 1 }], pay: 'LINE Pay', last5: '12345' })).order;
  assert.deepEqual([o.pay, o.last5], ['LINE Pay', '']);
  assert.equal(order({ name: '測試乙', source: '官網', items: [{ id: tofu.id, qty: 1 }], pay: '信用卡' }).error.code, 'VALIDATION');
});

test('以 Excel 為準重設庫存：手動記的拿掉改記初存／買進／售出，團購售出照留；歸零；新增不上架的商品；預覽不改', () => {
  const { call, ok, tofu, order } = setup();
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, date: '2026-09-01', qty: 30, amount: 900, method: '買進' }] }));
  ok(call('adminShopStockMove', { type: 'out', rows: [{ id: tofu.id, date: '2026-09-02', qty: 25, method: '其他' }] }));
  ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 2 }] }));
  const code = ok(call('adminShopStock', {})).products.find((p) => p.id === tofu.id).code;
  const plan = { openDate: '2026-09-20', date: '2026-09-30', items: [
    { code, option: '', open: [7, 210], buy: [3, 90], sale: [4, 240] },
    { create: { name: '測試筍', category: '國內食品' }, open: [3, 450] }
  ] };
  const pre = ok(call('adminShopStockRealign', Object.assign({ dryRun: true }, plan)));
  assert.equal(pre.removed.length, 2);
  assert.deepEqual(pre.items.map((x) => [x.before, x.after, x.orderSale]), [[3, 6, 2], [0, 3, 0]]);
  assert.equal(ok(call('adminShopStock', {})).products.find((p) => p.id === tofu.id).stock, 3, '預覽不改');
  const r = ok(call('adminShopStockRealign', plan));
  assert.equal(r.created.length, 1);
  const st = ok(call('adminShopStock', {}));
  assert.equal(st.products.find((p) => p.id === tofu.id).stock, 6);
  const bamboo = st.products.find((p) => p.name === '測試筍');
  assert.equal(bamboo.stock, 3);
  assert.equal(bamboo.active, false, '新增的不上架');
  const rep = ok(call('adminShopStockReport', { from: '2026-01-01', to: '2026-12-31' })).rows.find((x) => x.id === tofu.id);
  assert.deepEqual([rep.open.qty, rep.buy.qty, rep.sub.qty, rep.sale.qty, rep.end.qty], [7, 3, 0, 4, 6]);
  // 再按一次：一樣的結果，不會重複新增商品；歸零
  ok(call('adminShopStockRealign', plan));
  assert.equal(ok(call('adminShop', {})).products.filter((p) => p.name === '測試筍').length, 1);
  ok(call('adminShopStockRealign', { openDate: '2026-09-20', items: [{ code: bamboo.code, option: '' }] }));
  assert.equal(ok(call('adminShopStock', {})).products.find((p) => p.name === '測試筍').stock, 0);
  // 團購賣得比 Excel 多：擋下
  assert.match(JSON.stringify(call('adminShopStockRealign', { openDate: '2026-09-20', items: [{ code, option: '', sale: [1, 60] }] }).error), /團購訂單已經賣了 2/);
});

test('記帳的進貨跟庫存同步：重設拿掉的買進從記帳拿掉，重設記的買進補進記帳；預覽不改', () => {
  const { call, ok, tofu } = setup();
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, date: '2026-09-01', qty: 30, amount: 900, method: '買進' }] }));
  const buys = () => ok(call('adminShopLedger', { year: 2026 })).accounts.find((a) => a.name === '零用金').entries.filter((e) => e.category === '進貨').map((e) => e.amount);
  assert.deepEqual(buys(), [900]);
  const code = ok(call('adminShopStock', {})).products.find((p) => p.id === tofu.id).code;
  ok(call('adminShopStockRealign', { openDate: '2026-09-20', date: '2026-09-30', items: [{ code, option: '', open: [7, 210], buy: [3, 90] }] }));
  assert.deepEqual(buys(), [900], '重設不動記帳');
  const pre = ok(call('adminShopLedgerStockSync', { dryRun: true }));
  assert.deepEqual([pre.before, pre.after, pre.changes.length], [900, 90, 2]);
  assert.deepEqual(buys(), [900], '預覽不改');
  ok(call('adminShopLedgerStockSync', {}));
  assert.deepEqual(buys(), [90]);
  assert.equal(ok(call('adminShopLedgerStockSync', { dryRun: true })).changes.length, 0, '再同步一次沒有要改的');
});

test('損益表的成本：期初＋進貨＋其他加－其他減－期末＝銷貨成本（和進銷存一樣）', () => {
  const { call, ok, tofu } = setup();
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, date: '2026-09-01', qty: 10, amount: 300, method: '買進' }] }));
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, date: '2026-09-02', qty: 2, amount: 60, method: '盤盈' }] }));
  ok(call('adminShopStockMove', { type: 'out', rows: [{ id: tofu.id, date: '2026-09-03', qty: 1, method: '試吃' }] }));
  ok(call('adminShopStockMove', { type: 'out', rows: [{ id: tofu.id, date: '2026-09-04', qty: 3, method: '售出' }] }));
  const L = ok(call('adminShopLedger', { year: 2026 }));
  const rep = ok(call('adminShopStockReport', { from: '2026-01-01', to: '2026-12-31' }));
  assert.deepEqual([L.is.otherAdd, L.is.otherSub], [60, 30]);
  assert.equal(L.is.cogs, rep.total.saleCost.amount);
  assert.equal(L.is.cogs, L.is.openInv + L.is.purchases + L.is.otherAdd - L.is.otherSub - L.is.closeInv);
});

test('後台改單：團購網頁的訂單不用選怎麼認識的、不加進成員；錯誤訊息寫「訂單沒有送出」', () => {
  const { env, call, ok, gid, ids, tofu, order } = setup();
  const g = ok(call('adminShopGroup', { id: gid })).group;
  ok(call('adminShopSaveGroup', { group: { id: gid, name: g.name, description: g.description, deadline: g.deadline, pickups: ids, payInfo: g.payInfo, items: g.itemSettings, web: true } }));
  const w = ok(order({ name: '測試庚', phone: '0912000777', items: [{ id: tofu.id, qty: 1 }] })).order;
  const members = env.sheets['成員'].data.length;
  const r = ok(call('adminShopOrder', { groupId: gid, orderId: w.id, name: w.name, method: '出攤', pickupId: ids[0], pay: '現場', items: [{ id: tofu.id, qty: 3 }], note: '改數量' }));
  assert.equal(r.order.items[0].qty, 3);
  assert.equal(env.sheets['成員'].data.length, members, '不加進成員');
  // 後台幫新朋友下單沒選怎麼認識的：訊息是訂單的
  const bad = call('adminShopOrder', { groupId: gid, name: '測試辛', method: '出攤', pickupId: ids[0], pay: '現場', items: [{ id: tofu.id, qty: 1 }] });
  assert.match(bad.error.message, /訂單沒有送出/);
});

test('出攤場次都過了、還沒截止的團照樣列出來（2026/11/24）；過去的場次不列、不能選；後台可以', () => {
  const { env, call, ok, gid, ids, tofu, order } = setup();
  const g = ok(call('adminShopGroup', { id: gid })).group;
  ok(call('adminShopSaveGroup', { group: { id: gid, name: g.name, deadline: '2026-10-30 22:00', pickups: ids, items: g.itemSettings, methods: ['出攤', '自取'], spots: [{ name: '竹北', address: '測試市測試路1號' }] } }));
  ok(order({ name: '王小明', source: '官網', items: [{ id: tofu.id, qty: 1 }], pickupId: ids[0] })); // 10/1 選第一場
  env.clock.now = Date.UTC(2026, 9, 20, 2); // 台北 10/20：第一場（10/18）過了
  let pub = ok(env.get({ action: 'getShop' })).groups.find((x) => x.id === gid);
  assert.deepEqual(pub.pickups.map((p) => p.id), [ids[1]], '只列還沒到的場次');
  assert.match(JSON.stringify(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 1 }], pickupId: ids[0] }).error), /已經過了/);
  assert.equal(order({ name: '王小明', items: [{ id: tofu.id, qty: 2 }], pickupId: ids[0] }).ok, true, '原本那張的場次照舊可以');
  env.clock.now = Date.UTC(2026, 9, 27, 2); // 台北 10/27：兩場都過了，還沒截止
  pub = ok(env.get({ action: 'getShop' })).groups.find((x) => x.id === gid);
  assert.ok(pub, '還沒截止就要列');
  assert.deepEqual([pub.pickups.length, pub.pickupsPast], [0, true]);
  assert.equal(ok(env.get({ action: 'getShop', web: '1' })).groups.some((x) => x.id === gid), true, '團購網頁也列');
  const r = order({ name: '測試乙', source: '官網', items: [{ id: tofu.id, qty: 1 }], method: '自取', spot: '竹北', pickupId: '', tel: '0912000000' }); assert.equal(r.ok, true, JSON.stringify(r.error));
  env.clock.now = Date.UTC(2026, 9, 31, 2); // 截止、出攤也都過了 → 不列
  assert.equal(ok(env.get({ action: 'getShop' })).groups.some((x) => x.id === gid), false);
});

test('取貨場次可以自己加（日期、時間、地點）、和行事曆的活動混著用；刪掉還有訂單會提醒（2026/11/25）', () => {
  const { env, call, ok, gid, ids, tofu, order } = setup();
  const g = ok(call('adminShopGroup', { id: gid })).group;
  const save = (pickups) => call('adminShopSaveGroup', { group: { id: gid, name: g.name, deadline: g.deadline, pickups, items: g.itemSettings } });
  assert.match(JSON.stringify(save([ids[0], { date: '', location: '竹北' }]).error), /請填日期/);
  assert.match(JSON.stringify(save([{ date: '2026-10-20', startTime: '10:00', location: '' }]).error), /請填地點/);
  ok(save([ids[0], { date: '2026-10-20', startTime: '10:00', location: '竹北' }]));
  let pub = ok(env.get({ action: 'getShop' })).groups[0];
  assert.deepEqual(pub.pickups.map((p) => [p.date, p.startTime, p.location, !!p.custom]), [['2026-10-18', '09:00', '宏宗聖堂道學院', false], ['2026-10-20', '10:00', '竹北', true]]);
  const mine = pub.pickups[1];
  assert.match(mine.id, /^P-/);
  const o = ok(order({ name: '王小明', source: '官網', items: [{ id: tofu.id, qty: 1 }], pickupId: mine.id }));
  assert.equal(o.order.pickup.location, '竹北');
  // 改時間：id 不變，訂單跟著
  ok(save([ids[0], { id: mine.id, date: '2026-10-20', startTime: '14:00', location: '竹北' }]));
  pub = ok(env.get({ action: 'getShop' })).groups[0];
  assert.deepEqual([pub.pickups[1].id, pub.pickups[1].startTime], [mine.id, '14:00']);
  assert.deepEqual(ok(call('adminShopGroup', { id: gid })).group.pickupIds, [ids[0], mine.id]);
  // 刪掉還有訂單的那場：存得了，提醒
  const r = ok(save([ids[0]]));
  assert.match(JSON.stringify(r.warnings), /拿掉的取貨場次還有 1 張訂單/);
  assert.equal(env.sheets['團購'].data.find((x) => x[0] === gid)[4], ids[0], '都是活動：照舊存逗號');
});

test('刪場次時可以把訂單移到別場（moves），也可以移到剛加的場次（2026/11/30）', () => {
  const { env, call, ok, gid, ids, tofu, order } = setup();
  const g = ok(call('adminShopGroup', { id: gid })).group;
  const save = (pickups, moves) => call('adminShopSaveGroup', { group: { id: gid, name: g.name, deadline: g.deadline, pickups, items: g.itemSettings, moves } });
  ok(save([ids[0], { id: 'P-old1', date: '2026-10-20', startTime: '10:00', location: '竹北' }]));
  ok(order({ name: '王小明', source: '官網', items: [{ id: tofu.id, qty: 1 }], pickupId: 'P-old1' }));
  ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 1 }], pickupId: 'P-old1' }));
  // 亂填的 moves 不理（from 沒拿掉、to 不存在）
  const r0 = ok(save([ids[0], { id: 'P-old1', date: '2026-10-20', startTime: '10:00', location: '竹北' }], [{ from: 'P-old1', to: ids[0] }, { from: ids[0], to: 'P-nope' }]));
  assert.equal(r0.moved, 0);
  // 刪掉 P-old1、加一場新的 P-new1，訂單移過去
  const r = ok(save([ids[0], { id: 'P-new1', date: '2026-10-25', startTime: '', location: '關新' }], [{ from: 'P-old1', to: 'P-new1' }]));
  assert.equal(r.moved, 2);
  assert.doesNotMatch(JSON.stringify(r.warnings), /拿掉的取貨場次/);
  const d = ok(call('adminShopGroup', { id: gid }));
  assert.deepEqual(d.orders.filter((o) => o.status !== '已取消').map((o) => [o.pickupId, o.pickupDate]), [['P-new1', '2026-10-25'], ['P-new1', '2026-10-25']]);
});

test('📊 全部訂單：所有團購的有效訂單、新的在上面、帶團購名稱（2026/11/30）', () => {
  const { call, ok, gid, ids, tofu, order } = setup();
  ok(order({ name: '王小明', source: '官網', items: [{ id: tofu.id, qty: 2 }], pickupId: ids[0] }));
  const o2 = ok(order({ name: '測試甲', source: '官網', items: [{ id: tofu.id, qty: 1 }], pickupId: ids[0] }));
  ok(call('adminShopOrderSet', { orderId: o2.order.id, cancel: true }));
  const d = ok(call('adminShopAllOrders', {}));
  assert.equal(d.orders.length, 1, '取消的不列');
  assert.equal(d.orders[0].name, '王小明');
  assert.equal(d.orders[0].groupId, gid);
  assert.ok(d.orders[0].groupName);
  assert.ok(d.orders[0].total > 0);
  assert.equal(d.orders[0].phone, undefined, '不回電話');
});

test('🧾 現場收銀：照商品庫售價、買多優惠、現場折扣；存成已付已取貨的現場訂單，扣庫存、記帳；可以改、取消（2026/12/6）', () => {
  const { env, call, ok, ids, tofu, jam } = setup();
  ok(call('adminShopStockMove', { type: 'in', rows: [{ id: tofu.id, qty: 10, cost: 30, method: '買進' }] }));
  // 還沒到的場次不能收銀
  assert.equal(call('adminShopCashSave', { dutyId: ids[0], items: [{ id: tofu.id, qty: 1 }], pay: '現場' }).error.code, 'VALIDATION');
  env.clock.now = Date.UTC(2026, 9, 18, 3, 0, 0); // 台北 10/18 11:00（出攤那天）
  const first = ok(call('adminShopCash', {}));
  assert.equal(first.suggest, ids[0], '預設今天的植素園出攤');
  const d = ok(call('adminShopCash', { dutyId: ids[0] }));
  assert.equal(d.products.find((p) => p.id === tofu.id).price, 60, '照商品庫售價');
  assert.equal(d.products.find((p) => p.id === tofu.id).left, 10);
  assert.equal(call('adminShopCashSave', { dutyId: ids[0], items: [], pay: '現場' }).error.code, 'VALIDATION');
  assert.equal(call('adminShopCashSave', { dutyId: ids[0], items: [{ id: tofu.id, qty: 1 }], pay: '刷卡' }).error.code, 'VALIDATION');
  const r = ok(call('adminShopCashSave', { dutyId: ids[0], items: [{ id: tofu.id, qty: 2 }, { id: jam.id, qty: 1 }], pay: 'LINE Pay', discount: 10 }));
  assert.equal(r.order.total, 60 * 2 + 150 - 10);
  assert.equal(r.order.name, '現場客人');
  assert.deepEqual([r.order.paid, r.order.picked, r.order.confirmed, r.order.method], [true, true, true, '現場']);
  assert.deepEqual(r.warnings.length, 1, '果醬沒有庫存：照樣賣，提醒');
  assert.equal(ok(call('adminShopStock', {})).products.find((p) => p.id === tofu.id).stock, 8);
  // 記帳：LINE Pay＝銀行存款的銷貨收入，日期＝那天
  const bank = () => ok(call('adminShopLedger', { year: 2026 })).accounts.find((a) => a.name === '銀行存款').entries.filter((e) => e.source === 'O:' + r.order.id + ':paid');
  assert.deepEqual(bank().map((e) => [e.date, e.category, e.amount]), [['2026-10-18', '銷貨收入', 260]]);
  // 出攤銷售統計表：收銀一欄自動帶入，應有扣掉
  const row = ok(call('adminShopStall', { dutyId: ids[0] })).rows.find((x) => x.id === tofu.id);
  assert.deepEqual([row.before, row.pre, row.cash, row.onsite, row.expected, row.revenue], [10, 0, 2, 0, 8, 120 - 0 * 1 - Math.floor(10 * 120 / 270) - 0]);
  // 存統計表（現場另外賣 1 個、點到 7 個）：不會把收銀的蓋掉
  ok(call('adminShopStallSave', { dutyId: ids[0], rows: [{ id: tofu.id, onsite: 1, price: 60, actual: 7 }] }));
  const row2 = ok(call('adminShopStall', { dutyId: ids[0] })).rows.find((x) => x.id === tofu.id);
  assert.deepEqual([row2.cash, row2.onsite, row2.expected, row2.actual], [2, 1, 7, 7]);
  // 這場賣的、全部訂單
  assert.equal(ok(call('adminShopCash', { dutyId: ids[0] })).sales.length, 1);
  const all = ok(call('adminShopAllOrders', {})).orders;
  assert.equal(all[0].groupName, '現場收銀');
  assert.equal(all[0].cash, true);
  // 不在團購的取貨名單
  assert.equal(ok(call('adminShopGroup', { id: ok(call('adminShop', {})).groups[0].id })).orders.length, 0);
  // 改：豆腐改 1 個、付現、填名字
  const e = ok(call('adminShopCashSave', { dutyId: ids[0], orderId: r.order.id, name: '王小明', items: [{ id: tofu.id, qty: 1 }], pay: '現場' }));
  assert.deepEqual([e.updated, e.order.total, e.order.name], [true, 60, '王小明']);
  assert.equal(bank().length, 0, '改成付現，銀行那筆拿掉');
  assert.equal(ok(call('adminShopStock', {})).products.find((p) => p.id === tofu.id).stock, 10 - 1 - 1 + 0 /* 盤點 7＝應有 7 */);
  // 取消：庫存還回去、不列
  ok(call('adminShopOrderSet', { orderId: r.order.id, cancel: true }));
  assert.equal(ok(call('adminShopCash', { dutyId: ids[0] })).sales.length, 0);
  assert.equal(ok(call('adminShopAllOrders', {})).orders.length, 0);
});

test('🧾 現場收銀：其他（不是出攤）＝今天；唯讀不能賣', () => {
  const { env, call, ok, tofu } = setup();
  const r = ok(call('adminShopCashSave', { dutyId: '', name: '測試甲', items: [{ id: tofu.id, qty: 1 }], pay: '現場' }));
  assert.equal(r.order.pickupDate, '2026-10-01');
  assert.equal(ok(call('adminShopCash', { dutyId: '' })).sales.length, 1);
  assert.equal(env.post({ action: 'adminShopCashSave', dutyId: '', items: [{ id: tofu.id, qty: 1 }], pay: '現場' }).ok, false);
});

test('⚡ 只記數量：照原價、不算買多優惠，標 quick；一筆一筆結帳照樣算優惠（2026/12/6）', () => {
  const { call, ok, tofu } = setup();
  ok(call('adminShopSavePromo', { promo: { name: '', productIds: [tofu.id], tiers: [{ qty: 2, price: 100 }], active: true } }));
  const cartSale = ok(call('adminShopCashSave', { dutyId: '', items: [{ id: tofu.id, qty: 2 }], pay: '現場' })).order;
  assert.equal(cartSale.total, 100, '一筆一筆結帳算優惠');
  const q = ok(call('adminShopCashSave', { dutyId: '', items: [{ id: tofu.id, qty: 2 }], pay: 'LINE Pay', quick: true })).order;
  assert.deepEqual([q.total, q.quick, q.name, q.pay], [120, true, '現場客人', 'LINE Pay']);
  // 改「只記數量」那筆還是照原價
  assert.equal(ok(call('adminShopCashSave', { dutyId: '', orderId: q.id, items: [{ id: tofu.id, qty: 4 }], pay: 'LINE Pay' })).order.total, 240);
  const sales = ok(call('adminShopCash', { dutyId: '' })).sales;
  assert.deepEqual(sales.map((o) => o.quick).sort(), [false, true]);
});

test('📷 條碼：商品、規格各記一個；不能重複、格式要對；收銀頁不認得的條碼可以記給商品（2026/12/8）', () => {
  const { call, ok, tofu } = setup();
  ok(call('adminShopSaveProduct', { product: { id: tofu.id, name: '手工豆腐', price: '60', barcode: '4710000000011' } }));
  const tea = ok(call('adminShopSaveProduct', { product: { name: '花茶', price: '', options: { label: '口味', options: [{ name: '玫瑰', price: '100', barcode: '4710000000028' }, { name: '洋甘菊', price: '120' }] } } })).product;
  assert.equal(tea.options.options[0].barcode, '4710000000028');
  // 重複、格式
  assert.match(JSON.stringify(call('adminShopSaveProduct', { product: { name: '果乾', price: '50', barcode: '4710000000011' } }).error), /已經是「手工豆腐」的了/);
  assert.match(JSON.stringify(call('adminShopSaveProduct', { product: { name: '果乾', price: '50', barcode: '條碼' } }).error), /條碼只能/);
  // 改自己不算重複
  ok(call('adminShopSaveProduct', { product: { id: tofu.id, name: '手工豆腐', price: '60', barcode: '4710000000011' } }));
  // 收銀頁拿得到條碼
  const d = ok(call('adminShopCash', { dutyId: '' }));
  assert.equal(d.products.find((p) => p.id === tofu.id).barcode, '4710000000011');
  assert.equal(d.products.find((p) => p.id === tea.id).options[0].barcode, '4710000000028');
  // 記給規格
  ok(call('adminShopBarcodeSet', { id: tea.id, option: '洋甘菊', barcode: '4710000000035' }));
  assert.match(JSON.stringify(call('adminShopBarcodeSet', { id: tofu.id, option: '', barcode: '4710000000035' }).error), /洋甘菊/);
  assert.match(JSON.stringify(call('adminShopBarcodeSet', { id: tea.id, option: '', barcode: '4710000000042' }).error), /規格/);
  const d2 = ok(call('adminShopCash', { dutyId: '' }));
  assert.equal(d2.products.find((p) => p.id === tea.id).options[1].barcode, '4710000000035');
  // 存商品時沒帶條碼的規格會清掉；帶了就留著
  const back = ok(call('adminShopSaveProduct', { product: { id: tea.id, name: '花茶', price: '', options: { label: '口味', options: [{ name: '玫瑰', was: '玫瑰', price: '100', barcode: '4710000000028' }, { name: '洋甘菊', was: '洋甘菊', price: '120', barcode: '4710000000035' }] } } })).product;
  assert.equal(back.options.options[1].barcode, '4710000000035');
});

test('🧾 收銀帳號：只能用現場收銀（賣、改、取消現場收銀的單、記條碼），其他後台都不行（2026/12/8）', () => {
  const { env, call, ok, tofu, order } = setup();
  ok(call('adminSaveAccount', { account: { account: '出攤員工甲', role: '收銀', password: 'abc12345' } }));
  const tok = env.post({ action: 'adminLogin', account: '出攤員工甲', password: 'abc12345' }).data.token;
  const as = (action, body) => env.post(Object.assign({ action, token: tok }, body));
  ok(as('adminShopCash', {}));
  const sale = ok(as('adminShopCashSave', { dutyId: '', items: [{ id: tofu.id, qty: 2 }], pay: '現場' })).order;
  ok(as('adminShopCashSave', { dutyId: '', orderId: sale.id, items: [{ id: tofu.id, qty: 3 }], pay: 'LINE Pay' }));
  ok(as('adminShopBarcodeSet', { id: tofu.id, option: '', barcode: '4710000000011' }));
  ok(as('adminMembers', {}));
  // 不能改付款、取貨；只能取消
  assert.equal(as('adminShopOrderSet', { orderId: sale.id, paid: false }).error.code, 'FORBIDDEN');
  ok(as('adminShopOrderSet', { orderId: sale.id, cancel: true, paid: false }));
  const s2 = ok(call('adminShopAllOrders', {}));
  assert.ok(s2.orders.find((o) => o.id === sale.id) === undefined || s2.orders.find((o) => o.id === sale.id).paid !== false);
  // 團購訂單不能動
  const web = order({ name: '測試甲', source: '官方 LINE', items: [{ id: tofu.id, qty: 1 }] });
  assert.equal(web.ok, true, JSON.stringify(web.error));
  assert.equal(as('adminShopOrderSet', { orderId: web.data.order.id, cancel: true }).error.code, 'FORBIDDEN');
  // 其他後台都不行
  ['adminShop', 'adminShopStock', 'adminShopSaveProduct', 'adminShopLedger', 'adminShopStall', 'adminRecent', 'adminDutyList', 'adminAccounts', 'adminStats'].forEach((a) => {
    assert.equal(as(a, { product: { name: 'x', price: 1 } }).error.code, 'FORBIDDEN', a);
  });
});
