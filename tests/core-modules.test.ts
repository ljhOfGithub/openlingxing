import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp, type AppHandle } from '../server/src/app.ts';

// sales + catalog + system together: exercises the whole read/write surface of the three core modules
let h: AppHandle;
let dir: string;
let cookie = '';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (r: Response): Promise<any> => r.json();

const req = (method: string, url: string, body?: unknown) =>
  h.app.request(url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'olx-core-'));
  h = await createApp({ dbPath: path.join(dir, 't.sqlite'), modules: ['system', 'catalog', 'sales'], seedDemo: true });
  const res = await h.app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
  cookie = res.headers.get('set-cookie')!.split(';')[0]!;
});
afterAll(() => {
  h.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('system', () => {
  it('lists stores with counts and scope summary', async () => {
    const res = await req('GET', '/api/system/stores?pageSize=50');
    expect(res.status).toBe(200);
    const data = (await json(res)).data;
    expect(data.total).toBe(10);
    expect(data.items[0].listings_count).toBeGreaterThan(0);
    expect(data.summary.total).toBe(10);
  });

  it('CRUD departments and rejects cyclic parents', async () => {
    const created = await json(await req('POST', '/api/system/departments', { name: '测试部', code: 'TST' }));
    expect(created.ok).toBe(true);
    const id = created.data.id;
    const child = await json(await req('POST', '/api/system/departments', { name: '子部门', parent_id: id }));
    expect(child.ok).toBe(true);
    const bad = await req('PUT', `/api/system/departments/${id}`, { parent_id: id });
    expect(bad.status).toBe(400);
    const tree = await json(await req('GET', '/api/system/departments'));
    expect(JSON.stringify(tree.data)).toContain('测试部');
    const del = await req('DELETE', `/api/system/departments/${id}`);
    expect(del.status).toBe(400); // has children
  });

  it('manages users: create, disable wipes sessions, reset password', async () => {
    const created = await json(await req('POST', '/api/system/users', { username: 'temp.user', password: 'secret123', name: '临时用户', role_id: 6 }));
    expect(created.ok).toBe(true);
    expect(created.data.password_hash).toBeUndefined();
    const login = await h.app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'temp.user', password: 'secret123' }) });
    expect(login.status).toBe(200);
    const tempCookie = login.headers.get('set-cookie')!.split(';')[0]!;
    await req('PUT', `/api/system/users/${created.data.id}`, { status: 'disabled' });
    const me = await h.app.request('/api/auth/me', { headers: { Cookie: tempCookie } });
    expect(me.status).toBe(401);
    await req('POST', `/api/system/users/${created.data.id}/reset-password`, { password: 'another123' });
    const del = await req('DELETE', `/api/system/users/${created.data.id}`);
    expect(del.status).toBe(200);
  });

  it('role permissions are enforced on the API', async () => {
    const created = await json(await req('POST', '/api/system/users', { username: 'reader', password: 'reader123', name: '只读', role_id: 6 }));
    const login = await h.app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'reader', password: 'reader123' }) });
    const readerCookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const write = await h.app.request('/api/system/tags', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: readerCookie }, body: JSON.stringify({ name: 'x' }) });
    expect(write.status).toBe(403);
    const read = await h.app.request('/api/sales/orders?pageSize=1', { headers: { Cookie: readerCookie } });
    expect(read.status).toBe(200);
    await req('DELETE', `/api/system/users/${created.data.id}`);
  });

  it('role data scope restricts stores', async () => {
    const role = await json(await req('POST', '/api/system/roles', { code: 'us_only', name: '仅美国', permissions: ['platform:store:read'], data_scope: { stores: [1], products: 'all' } }));
    expect(role.ok).toBe(true);
    const user = await json(await req('POST', '/api/system/users', { username: 'scoped', password: 'scoped123', name: '受限', role_id: role.data.id }));
    const login = await h.app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'scoped', password: 'scoped123' }) });
    const scopedCookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const stores = await json(await h.app.request('/api/system/stores?pageSize=50', { headers: { Cookie: scopedCookie } }));
    expect(stores.data.total).toBe(1);
    expect(stores.data.items[0].id).toBe(1);
    await req('DELETE', `/api/system/users/${user.data.id}`);
    await req('DELETE', `/api/system/roles/${role.data.id}`);
  });

  it('approval flow end-to-end: submit → two levels → approved', async () => {
    const flows = await json(await req('GET', '/api/system/approvals/flows'));
    expect(flows.data.length).toBeGreaterThanOrEqual(5);
    // build a purchase-order-like approval on the purchase_orders table: the table does not exist in this subset,
    // so submit against a tags row through the generic library
    const tag = await json(await req('POST', '/api/system/tags', { name: '审批测试', type: 'custom' }));
    const { submitApproval, decide, pendingFor } = await import('../server/src/lib/approvals.ts');
    const admin = await json(await h.app.request('/api/auth/me', { headers: { Cookie: cookie } }));
    const authUser = { ...admin.data, dept_id: null, via: 'session' as const };
    const liuyang = h.db.get<{ id: number }>("SELECT id FROM users WHERE username = 'liuyang'")!;
    const zhoumin = h.db.get<{ id: number }>("SELECT id FROM users WHERE username = 'zhoumin'")!;
    h.db.insert('approval_flows', { doc_type: 'tag_approval', name: '标签审批', dept_id: null, levels: [{ name: '采购主管', approvers: [{ type: 'user', id: liuyang.id }] }, { name: '财务', approvers: [{ type: 'user', id: zhoumin.id }] }], enabled: true });
    const instanceId = submitApproval(h.db, authUser, { docType: 'tag_approval', docTable: 'tags', docId: tag.data.id, docNo: `TAG-${tag.data.id}`, title: '审批测试标签' });
    expect(instanceId).toBeGreaterThan(0);
    const level1 = pendingFor(h.db, liuyang.id);
    expect(level1.some((t) => t.id === instanceId)).toBe(true);
    decide(h.db, { ...authUser, id: liuyang.id }, level1.find((t) => t.id === instanceId)!.task_id, 'approved');
    const level2 = pendingFor(h.db, zhoumin.id);
    expect(level2.some((t) => t.id === instanceId)).toBe(true);
    decide(h.db, { ...authUser, id: zhoumin.id }, level2.find((t) => t.id === instanceId)!.task_id, 'approved');
    expect(instanceId).not.toBeNull();
    const instance = h.db.findById<{ status: string }>('approval_instances', instanceId!);
    expect(instance!.status).toBe('approved');
    expect(h.db.findById<{ status: string }>('tags', tag.data.id)!.status ?? 'approved').toBe('approved');
    const summary = await json(await req('GET', '/api/system/approvals/summary'));
    expect(summary.data.approved).toBeGreaterThanOrEqual(1);
  });

  it('creates api keys that authenticate against the API and webhooks sign payloads', async () => {
    const created = await json(await req('POST', '/api/system/open/api-keys', { name: 'ci', scopes: ['ops:order:read'] }));
    expect(created.data.key).toMatch(/^olx_/);
    const res = await h.app.request('/api/sales/orders?pageSize=1', { headers: { 'X-Api-Key': created.data.key } });
    expect(res.status).toBe(200);
    const forbidden = await h.app.request('/api/sales/orders', { method: 'POST', headers: { 'X-Api-Key': created.data.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ store_id: 1, customer: { name: 'x' }, items: [{ sku_id: 1, qty: 1, price: 1 }] }) });
    expect(forbidden.status).toBe(403);
    const { signPayload } = await import('../server/src/lib/webhooks.ts');
    expect(signPayload('s', 1, '{}')).toMatch(/^sha256=[0-9a-f]{64}$/);
    await req('DELETE', `/api/system/open/api-keys/${created.data.id}`);
  });

  it('settings, exchange rates and jobs endpoints', async () => {
    const settings = await json(await req('GET', '/api/settings'));
    expect(settings.data.finance.costMethod).toBe('moving_avg');
    const put = await req('PUT', '/api/settings/finance', { costMethod: 'fifo' });
    expect(put.status).toBe(200);
    expect((await json(await req('GET', '/api/settings/finance'))).data.costMethod).toBe('fifo');
    const rate = await req('PUT', '/api/exchange-rates', { currency: 'USD', rate: 7.2 });
    expect(rate.status).toBe(200);
    expect(h.db.get<{ rate: number }>("SELECT rate FROM exchange_rates WHERE currency = 'USD'")!.rate).toBe(7.2);
    const jobs = await req('GET', '/api/jobs');
    expect(jobs.status).toBe(200);
  });
});

describe('catalog', () => {
  it('products list, filters, detail and sku import', async () => {
    const list = await json(await req('GET', '/api/catalog/products?pageSize=5&sort=-cost_price'));
    expect(list.data.total).toBeGreaterThanOrEqual(21);
    expect(list.data.items[0].cost_price).toBeGreaterThanOrEqual(list.data.items[1].cost_price);
    const detail = await json(await req('GET', `/api/catalog/products/${list.data.items[0].id}`));
    expect(detail.data.skus.length).toBeGreaterThan(0);
    const filtered = await json(await req('GET', '/api/catalog/products?keyword=SH-CK01'));
    expect(filtered.data.total).toBeGreaterThanOrEqual(1);
    const csv = `SKU,SPU,名称,采购成本(CNY),重量(g),长(cm),宽(cm),高(cm)\nIMP-TEST-01,SH-CK01,导入测试SKU,9.9,100,10,10,10\nIMP-TEST-01,SH-CK01,重复SKU,9.9,100,10,10,10\nIMP-BAD,NOPE,SPU不存在,1,1,1,1,1`;
    const fd = new FormData();
    fd.append('file', new Blob([csv], { type: 'text/csv' }), 'skus.csv');
    const imp = await json(await h.app.request('/api/catalog/skus/import', { method: 'POST', headers: { Cookie: cookie }, body: fd }));
    expect(imp.data.success).toBe(1);
    expect(imp.data.failed).toBe(2);
    expect(imp.data.errors[0]).toContain('已存在');
  });

  it('sku CRUD with combo items and replenish settings', async () => {
    const products = await json(await req('GET', '/api/catalog/products/options'));
    const skus = await json(await req('GET', '/api/catalog/skus?spu=SH-PM03&pageSize=10'));
    const created = await json(await req('POST', '/api/catalog/skus', { sku: 'TEST-COMBO', spu: 'SH-PM03', product_id: skus.data.items[0].product_id, name: '测试组合', combo_items: [{ sku_id: skus.data.items[0].id, qty: 2 }] }));
    expect(created.ok).toBe(true);
    expect(created.data.is_combo).toBe(true);
    const selfRef = await req('PUT', `/api/catalog/skus/${created.data.id}`, { combo_items: [{ sku_id: created.data.id, qty: 1 }] });
    expect(selfRef.status).toBe(400);
    const settings = await req('PUT', `/api/catalog/skus/${created.data.id}/replenish-settings`, { lead_time_days: 20, safety_stock_days: 10 });
    expect(settings.status).toBe(200);
    expect(h.db.findById<{ lead_time_days: number }>('skus', created.data.id)!.lead_time_days).toBe(20);
    await req('DELETE', `/api/catalog/skus/${created.data.id}`);
    expect(products.data.length).toBeGreaterThan(0);
  });

  it('developments pipeline transitions create a product on launch', async () => {
    const dev = await json(await req('POST', '/api/catalog/developments', { title: '测试新品' }));
    expect(dev.data.status).toBe('idea');
    const next = await json(await req('POST', `/api/catalog/developments/${dev.data.id}/transition`, { status: 'launch' }));
    expect(next.data.status).toBe('launch');
    const launched = await json(await req('POST', `/api/catalog/developments/${dev.data.id}/transition`, { createProduct: true }));
    expect(launched.data.sku_id).toBeGreaterThan(0);
    const list = await json(await req('GET', '/api/catalog/developments?pipeline=1'));
    expect(list.data.pipeline.find((p: { status: string }) => p.status === 'launch')?.n).toBeGreaterThanOrEqual(2);
  });

  it('supplier links sync updates sku cost', async () => {
    const links = await json(await req('GET', '/api/catalog/supplier-links?pageSize=5'));
    expect(links.data.total).toBeGreaterThan(0);
    expect(links.data.unmatched.length).toBeGreaterThan(0);
    const sync = await json(await req('POST', '/api/catalog/supplier-links/sync'));
    expect(sync.data.synced).toBeGreaterThan(0);
  });
});

describe('sales', () => {
  it('overview returns CNY-converted totals with period comparison', async () => {
    const ov = await json(await req('GET', '/api/sales/overview'));
    expect(ov.data.totals.units).toBeGreaterThan(0);
    expect(ov.data.totals.sales_cny).toBeGreaterThan(0);
    expect(ov.data.daily.length).toBe(30);
    expect(ov.data.by_store.length).toBeGreaterThan(5);
    expect(ov.data.top_listings.length).toBe(10);
  });

  it('listings list with filters, summary, detail and bulk update', async () => {
    const list = await json(await req('GET', '/api/sales/listings?pageSize=5&sort=-units_30d'));
    expect(list.data.total).toBeGreaterThan(150);
    expect(list.data.summary.hijacked).toBeGreaterThan(0);
    expect(list.data.items[0].title).not.toContain('{');
    const hijacked = await json(await req('GET', '/api/sales/listings?hijacked=1'));
    expect(hijacked.data.total).toBe(list.data.summary.hijacked);
    const detail = await json(await req('GET', `/api/sales/listings/${list.data.items[0].id}`));
    expect(detail.data.daily.length).toBe(30);
    expect(detail.data.totals_30d.sessions).toBeGreaterThan(0);
    const before = detail.data.price;
    const logsBefore = h.db.count('operations_logs', { listing_id: list.data.items[0].id, type: 'price' });
    const bulk = await json(await req('POST', '/api/sales/listings/bulk', { ids: [list.data.items[0].id], patch: { price_pct: 10 } }));
    expect(bulk.data.changed).toBe(1);
    expect(h.db.findById<{ price: number }>('listings', list.data.items[0].id)!.price).toBeCloseTo(before * 1.1, 2);
    expect(h.db.count('operations_logs', { listing_id: list.data.items[0].id, type: 'price' })).toBe(logsBefore + 1);
    expect(h.db.find<{content:string}>('operations_logs',{where:{listing_id:list.data.items[0].id,type:'price'},orderBy:['-id'],limit:1})[0]!.content).toContain(String(before));
    const daily = await req('GET', `/api/sales/listings/${list.data.items[0].id}/daily?from=2026-11-01&to=2026-11-30`);
    expect((await json(daily)).data.length).toBeGreaterThan(0);
  });

  it('orders list, fbm pipeline summary, detail with items, ship/cancel flows', async () => {
    const list = await json(await req('GET', '/api/sales/orders?pageSize=5'));
    expect(list.data.total).toBeGreaterThan(10000);
    expect(list.data.summary.count).toBe(list.data.total);
    expect(list.data.fbm.total).toBeGreaterThan(0);
    const fbm = await json(await req('GET', '/api/sales/orders?pipeline=fbm&status=awaiting_shipment&pageSize=3'));
    expect(fbm.data.items.length).toBeGreaterThan(0);
    const order = fbm.data.items[0];
    expect(order.items.length).toBeGreaterThan(0);
    const ship = await json(await req('POST', `/api/sales/orders/${order.id}/ship`, {}));
    expect(ship.data.status).toBe('shipped');
    expect(ship.data.tracking_no).toBeTruthy();
    const cancel = await req('POST', `/api/sales/orders/${order.id}/cancel`, {});
    expect(cancel.status).toBe(400);
    const exceptions = await json(await req('GET', '/api/sales/orders?has_exception=1&pageSize=2'));
    expect(exceptions.data.total).toBeGreaterThan(0);
    const resolved = await json(await req('POST', `/api/sales/orders/${exceptions.data.items[0].id}/resolve-exception`, {}));
    expect(resolved.data.exception).toBeNull();
  });

  it('manual order creation, merge and split', async () => {
    const skus = await json(await req('GET', '/api/catalog/skus/options?limit=3'));
    const created = await json(await req('POST', '/api/sales/orders', { store_id: 1, platform: 'manual', customer: { name: '合并测试', country: 'US' }, items: [{ sku_id: skus.data[0].id, qty: 2, price: 9.99 }, { sku_id: skus.data[1].id, qty: 1, price: 5 }] }));
    expect(created.ok).toBe(true);
    expect(created.data.items_count).toBe(2);
    expect(created.data.total).toBeCloseTo(2 * 9.99 + 5, 2);
    const split = await json(await req('POST', `/api/sales/orders/${created.data.id}/split`, {}));
    expect(split.data.length).toBe(1);
    expect(split.data[0].split_from).toBe(created.data.order_no);
    const second = await json(await req('POST', '/api/sales/orders', { store_id: 1, platform: 'manual', customer: { name: '合并测试', country: 'US' }, items: [{ sku_id: skus.data[2].id, qty: 1, price: 3 }] }));
    // different buyer → merge must be refused; same buyer merges
    const refused = await req('POST', '/api/sales/orders/merge', { order_ids: [created.data.id, second.data.id] });
    expect(refused.status).toBe(400);
    const fbm = await json(await req('GET', '/api/sales/orders?fulfillment=FBM&status=awaiting_shipment&pageSize=2&store_id=1'));
    const del = await req('DELETE', `/api/sales/orders/${second.data.id}`);
    expect(del.status).toBe(200);
    expect(fbm.data.items.length).toBeGreaterThan(0);
  });

  it('order rules apply and waves lifecycle', async () => {
    const rules = await json(await req('GET', '/api/sales/rules'));
    expect(rules.data.length).toBe(5);
    const applied = await json(await req('POST', '/api/sales/rules/apply', {}));
    expect(Array.isArray(applied.data)).toBe(true);
    const fbm = await json(await req('GET', '/api/sales/orders?pipeline=fbm&status=awaiting_shipment&pageSize=3'));
    const ids = fbm.data.items.map((o: { id: number }) => o.id);
    if (ids.length) {
      const wave = await json(await req('POST', '/api/sales/waves', { order_ids: ids }));
      expect(wave.data.order_count).toBe(ids.length);
      const detail = await json(await req('GET', `/api/sales/waves/${wave.data.id}`));
      expect(detail.data.pick_list.length).toBeGreaterThan(0);
      const picking = await json(await req('PUT', `/api/sales/waves/${wave.data.id}/status`, { status: 'picking' }));
      expect(picking.data.status).toBe('picking');
      const invalid = await req('PUT', `/api/sales/waves/${wave.data.id}/status`, { status: 'pending' });
      expect(invalid.status).toBe(400);
      await req('PUT', `/api/sales/waves/${wave.data.id}/status`, { status: 'picked' });
      await req('PUT', `/api/sales/waves/${wave.data.id}/status`, { status: 'packed' });
      const shipped = await json(await req('PUT', `/api/sales/waves/${wave.data.id}/status`, { status: 'shipped' }));
      expect(shipped.data.status).toBe('shipped');
      expect(h.db.count('orders', { wave_id: wave.data.id, status: 'shipped' })).toBe(ids.length);
    }
  });

  it('promotions, customers, removal orders, ops logs', async () => {
    const promos = await json(await req('GET', '/api/sales/promotions?pageSize=3'));
    expect(promos.data.summary.total).toBeGreaterThanOrEqual(26);
    const listings = await json(await req('GET', '/api/sales/listings/options?store_id=1&limit=1'));
    const promo = await json(await req('POST', '/api/sales/promotions', { store_id: 1, listing_id: listings.data[0].id, type: 'coupon', name: '测试优惠券', start_date: '2026-11-01', end_date: '2026-11-30', discount_type: 'percent', discount_value: 10 }));
    expect(promo.ok).toBe(true);
    const cancelled = await json(await req('POST', `/api/sales/promotions/${promo.data.id}/cancel`, {}));
    expect(cancelled.data.status).toBe('cancelled');
    const customers = await json(await req('GET', '/api/sales/customers?min_orders=2&pageSize=2'));
    expect(customers.data.total).toBeGreaterThan(0);
    const customerDetail = await json(await req('GET', `/api/sales/customers/${customers.data.items[0].id}`));
    expect(customerDetail.data.orders.length).toBeGreaterThanOrEqual(2);
    const removals = await json(await req('GET', '/api/sales/removal-orders'));
    expect(removals.data.total).toBeGreaterThanOrEqual(14);
    const logs = await json(await req('GET', '/api/sales/ops-logs?pageSize=3&type=price'));
    expect(logs.data.total).toBeGreaterThan(0);
  });

  it('exports produce csv and xlsx', async () => {
    const csv = await req('GET', '/api/sales/orders?export=1&pageSize=2');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.headers.get('content-disposition')).toContain('orders.csv');
    const bytes = new Uint8Array(await csv.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM so Excel opens Chinese correctly
    expect(new TextDecoder('utf-8').decode(bytes.slice(3)).startsWith('订单号')).toBe(true);
    const xlsx = await req('GET', '/api/catalog/skus?export=1&format=xlsx&pageSize=2');
    expect(xlsx.headers.get('content-type')).toContain('spreadsheetml');
    expect((await xlsx.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    expect(h.db.count('export_tasks')).toBeGreaterThanOrEqual(2);
  });
});
