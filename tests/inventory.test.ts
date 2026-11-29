import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp, type AppHandle } from '../server/src/app.ts';

let h: AppHandle;
let dir: string;
let cookie = '';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (r: Response): Promise<any> => r.json();
const req = (method: string, url: string, body?: unknown) => h.app.request(url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
const stock = (skuId: number, wh: number) => h.db.get<{ available: number; locked: number; damaged: number; in_transit: number }>('SELECT available, locked, damaged, in_transit FROM stock WHERE sku_id = ? AND warehouse_id = ?', skuId, wh) ?? { available: 0, locked: 0, damaged: 0, in_transit: 0 };

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'olx-inventory-'));
  h = await createApp({ dbPath: path.join(dir, 't.sqlite'), modules: ['system', 'catalog', 'sales', 'inventory'], seedDemo: true });
  const res = await h.app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
  cookie = res.headers.get('set-cookie')!.split(';')[0]!;
});
afterAll(() => {
  h.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('inventory', () => {
  it('lists warehouses with stock/value summary and options', async () => {
    const res = await json(await req('GET', '/api/inventory/warehouses?pageSize=20'));
    expect(res.data.total).toBe(7);
    expect(res.data.summary.total).toBe(7);
    const local = res.data.items.find((w: { code: string }) => w.code === 'SZ-QH');
    expect(local.sku_count).toBeGreaterThan(40);
    expect(local.value_fifo).toBeGreaterThan(0);
    const options = await json(await req('GET', '/api/inventory/warehouses/options'));
    expect(options.data.find((w: { is_default: boolean }) => w.is_default).code).toBe('SZ-QH');
  });

  it('valuates stock with three methods and returns different unit costs', async () => {
    const fifo = await json(await req('GET', '/api/inventory/stock?cost_method=fifo&warehouse_type=local&pageSize=200'));
    const moving = await json(await req('GET', '/api/inventory/stock?cost_method=moving_avg&warehouse_type=local&pageSize=200'));
    const month = await json(await req('GET', '/api/inventory/stock?cost_method=month_avg&warehouse_type=local&pageSize=200'));
    expect(fifo.data.summary.qty).toBeGreaterThan(0);
    expect(fifo.data.cost_method).toBe('fifo');
    expect(moving.data.summary.value).toBeGreaterThan(0);
    expect(month.data.summary.value).toBeGreaterThan(0);
    const diff = fifo.data.items.some((f: { sku_id: number; warehouse_id: number; unit_cost_valued: number }, i: number) => Math.abs(f.unit_cost_valued - moving.data.items[i].unit_cost_valued) > 0.001 || Math.abs(f.unit_cost_valued - month.data.items[i].unit_cost_valued) > 0.001);
    expect(diff).toBe(true);
    expect(fifo.data.items[0].days_of_cover === null || typeof fifo.data.items[0].days_of_cover === 'number').toBe(true);
  });

  it('FBA stock view and lots/movements', async () => {
    const fba = await json(await req('GET', '/api/inventory/stock/fba'));
    expect(fba.data.summary.listings).toBeGreaterThan(150);
    expect(fba.data.summary.available).toBeGreaterThan(0);
    const lots = await json(await req('GET', '/api/inventory/lots?pageSize=5'));
    expect(lots.data.total).toBeGreaterThan(200);
    expect(lots.data.items[0].age_days).toBeGreaterThanOrEqual(0);
    const mv = await json(await req('GET', '/api/inventory/movements?type=transfer_in&pageSize=5'));
    expect(mv.data.total).toBeGreaterThan(0);
  });

  it('transfer order: create → submit (approval) → approve → ship → receive moves stock', async () => {
    const whs = (await json(await req('GET', '/api/inventory/warehouses/options'))).data as Array<{ id: number; code: string }>;
    const from = whs.find((w) => w.code === 'SZ-QH')!.id;
    const to = whs.find((w) => w.code === 'DG-CL')!.id;
    const lines = h.db.all<{ sku_id: number; available: number }>('SELECT sku_id, available FROM stock WHERE warehouse_id = ? AND available > 100 ORDER BY sku_id LIMIT 2', from);
    const items = lines.map((l, i) => ({ sku_id: l.sku_id, qty: 10 + i * 5 }));
    const before = lines.map((l) => stock(l.sku_id, from));
    const toBefore = lines.map((l) => stock(l.sku_id, to));
    const created = await json(await req('POST', '/api/inventory/transfer-orders', { from_warehouse_id: from, to_warehouse_id: to, items, reason: '测试调拨' }));
    expect(created.ok).toBe(true);
    expect(created.data.status).toBe('draft');
    const bad = await req('POST', '/api/inventory/transfer-orders', { from_warehouse_id: from, to_warehouse_id: from, items });
    expect(bad.status).toBe(400);
    const submit = await json(await req('POST', `/api/inventory/transfer-orders/${created.data.id}/submit`, {}));
    expect(submit.data.status).toBe('pending_approval');
    const shipBefore = await req('POST', `/api/inventory/transfer-orders/${created.data.id}/ship`, {});
    expect(shipBefore.status).toBe(400);
    // approve as zhaoqiang (warehouse manager configured in the seeded transfer flow)
    const login = await h.app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'zhaoqiang', password: 'demo123' }) });
    const zhao = login.headers.get('set-cookie')!.split(';')[0]!;
    const pending = await json(await h.app.request('/api/system/approvals/my/pending', { headers: { Cookie: zhao } }));
    const task = pending.data.find((t: { doc_id: number }) => t.doc_id === created.data.id);
    expect(task).toBeTruthy();
    const decided = await h.app.request(`/api/system/approvals/tasks/${task.task_id}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: zhao }, body: JSON.stringify({ decision: 'approved' }) });
    expect(decided.status).toBe(200);
    expect(h.db.findById<{ status: string }>('transfer_orders', created.data.id)!.status).toBe('approved');
    const ship = await json(await req('POST', `/api/inventory/transfer-orders/${created.data.id}/ship`, { tracking_no: 'TR-TEST-1' }));
    expect(ship.data.status).toBe('in_transit');
    lines.forEach((l, i) => {
      expect(stock(l.sku_id, from).available).toBe(before[i]!.available - items[i]!.qty);
      expect(stock(l.sku_id, to).in_transit).toBe(toBefore[i]!.in_transit + items[i]!.qty);
    });
    const receive = await json(await req('POST', `/api/inventory/transfer-orders/${created.data.id}/receive`, {}));
    expect(receive.data.status).toBe('received');
    lines.forEach((l, i) => {
      expect(stock(l.sku_id, to).available).toBe(toBefore[i]!.available + items[i]!.qty);
      expect(stock(l.sku_id, to).in_transit).toBe(toBefore[i]!.in_transit);
    });
    const detail = await json(await req('GET', `/api/inventory/transfer-orders/${created.data.id}`));
    expect(detail.data.movements.length).toBe(items.length * 2);
    expect(detail.data.approval.status).toBe('approved');
  });

  it('stock-in posts other_in and stock-out refuses insufficient stock', async () => {
    const wh = h.db.get<{ id: number }>("SELECT id FROM warehouses WHERE code = 'SZ-QH'")!;
    const sku = h.db.get<{ id: number }>('SELECT sku_id AS id FROM stock WHERE warehouse_id = ? LIMIT 1', wh.id)!;
    const before = stock(sku.id, wh.id).available;
    const created = await json(await req('POST', '/api/inventory/stock-in-orders', { warehouse_id: wh.id, category: 'return', reason: '买家退货', items: [{ sku_id: sku.id, qty: 7, unit_cost: 9.5 }] }));
    const submitted = await json(await req('POST', `/api/inventory/stock-in-orders/${created.data.id}/submit`, {}));
    // no approval flow configured for stock_in_order in the seed → posts immediately
    expect(['posted', 'pending_approval']).toContain(submitted.data.status);
    if (submitted.data.status === 'posted') expect(stock(sku.id, wh.id).available).toBe(before + 7);
    const tooMuch = await req('POST', '/api/inventory/stock-out-orders', { warehouse_id: wh.id, items: [{ sku_id: sku.id, qty: 999999 }] });
    expect(tooMuch.status).toBe(400);
  });

  it('stocktaking: create → enter counts → complete posts differences', async () => {
    const wh = h.db.get<{ id: number }>("SELECT id FROM warehouses WHERE code = 'SZ-QH'")!;
    const line = h.db.get<{ sku_id: number; available: number; locked: number; damaged: number }>('SELECT sku_id, available, locked, damaged FROM stock WHERE warehouse_id = ? AND available > 50 ORDER BY sku_id LIMIT 1', wh.id)!;
    const created = await json(await req('POST', '/api/inventory/stocktaking-orders', { warehouse_id: wh.id, sku_ids: [line.sku_id] }));
    expect(created.data.total_items).toBe(1);
    expect(created.data.items[0].system_qty).toBe(line.available + line.locked + line.damaged);
    const tooEarly = await req('POST', `/api/inventory/stocktaking-orders/${created.data.id}/complete`, {});
    expect(tooEarly.status).toBe(400);
    const saved = await json(await req('PUT', `/api/inventory/stocktaking-orders/${created.data.id}`, { counted: [{ sku_id: line.sku_id, counted_qty: line.available + line.locked + line.damaged + 3 }] }));
    expect(saved.data.status).toBe('counting');
    expect(saved.data.diff_items).toBe(1);
    const done = await json(await req('POST', `/api/inventory/stocktaking-orders/${created.data.id}/complete`, {}));
    expect(done.data.status).toBe('completed');
    expect(stock(line.sku_id, wh.id).available).toBe(line.available + 3);
    expect(h.db.count('stock_movements', { type: 'count_gain', ref_id: String(created.data.id) })).toBe(1);
  });

  it('adjustment order goes through approval and posts on final approval', async () => {
    const wh = h.db.get<{ id: number }>("SELECT id FROM warehouses WHERE code = 'SZ-QH'")!;
    const line = h.db.get<{ sku_id: number; available: number }>('SELECT sku_id, available FROM stock WHERE warehouse_id = ? AND available > 50 ORDER BY sku_id LIMIT 1', wh.id)!;
    const created = await json(await req('POST', '/api/inventory/adjustment-orders', { warehouse_id: wh.id, category: 'damage', reason: '破损', items: [{ sku_id: line.sku_id, qty: -2 }] }));
    const submitted = await json(await req('POST', `/api/inventory/adjustment-orders/${created.data.id}/submit`, {}));
    expect(submitted.data.status).toBe('pending_approval');
    const login = await h.app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'zhaoqiang', password: 'demo123' }) });
    const zhao = login.headers.get('set-cookie')!.split(';')[0]!;
    const pending = await json(await h.app.request('/api/system/approvals/my/pending', { headers: { Cookie: zhao } }));
    const task = pending.data.find((t: { doc_id: number }) => t.doc_id === created.data.id);
    await h.app.request(`/api/system/approvals/tasks/${task.task_id}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: zhao }, body: JSON.stringify({ decision: 'approved' }) });
    // level 2 is the finance role; admin may act on any task
    const pending2 = await json(await req('GET', '/api/system/approvals/instances?doc_type=adjustment_order&status=pending'));
    const inst = pending2.data.items.find((i: { doc_id: number }) => i.doc_id === created.data.id);
    const instDetail = await json(await req('GET', `/api/system/approvals/instances/${inst.id}`));
    const openTask = instDetail.data.tasks.find((t: { status: string }) => t.status === 'pending');
    await req('POST', `/api/system/approvals/tasks/${openTask.id}/decide`, { decision: 'approved' });
    const doc = h.db.findById<{ status: string }>('adjustment_orders', created.data.id)!;
    expect(doc.status).toBe('posted');
    expect(stock(line.sku_id, wh.id).available).toBe(line.available - 2);
  });

  it('quality check moves stock available → locked → available/damaged', async () => {
    const wh = h.db.get<{ id: number }>("SELECT id FROM warehouses WHERE code = 'SZ-QH'")!;
    const line = h.db.get<{ sku_id: number; available: number; locked: number; damaged: number }>('SELECT sku_id, available, locked, damaged FROM stock WHERE warehouse_id = ? AND available > 100 ORDER BY sku_id LIMIT 1', wh.id)!;
    const created = await json(await req('POST', '/api/inventory/quality-checks', { warehouse_id: wh.id, sku_id: line.sku_id, qty: 20 }));
    expect(created.data.status).toBe('pending');
    expect(stock(line.sku_id, wh.id).available).toBe(line.available - 20);
    expect(stock(line.sku_id, wh.id).locked).toBe(line.locked + 20);
    const done = await json(await req('POST', `/api/inventory/quality-checks/${created.data.id}/finish`, { failed_qty: 5 }));
    expect(done.data.status).toBe('partial');
    expect(done.data.passed_qty).toBe(15);
    expect(stock(line.sku_id, wh.id).available).toBe(line.available - 5);
    expect(stock(line.sku_id, wh.id).damaged).toBe(line.damaged + 5);
    expect(stock(line.sku_id, wh.id).locked).toBe(line.locked);
    const again = await req('POST', `/api/inventory/quality-checks/${created.data.id}/finish`, { failed_qty: 0 });
    expect(again.status).toBe(400);
  });

  it('scan receiving by sku / barcode and rejects unknown codes', async () => {
    const wh = h.db.get<{ id: number }>("SELECT id FROM warehouses WHERE code = 'SZ-QH'")!;
    const sku = h.db.get<{ id: number; sku: string }>('SELECT id, sku FROM skus ORDER BY id LIMIT 1')!;
    const before = stock(sku.id, wh.id).available;
    const res = await json(await req('POST', '/api/inventory/receive/scan', { warehouse_id: wh.id, code: sku.sku, qty: 12, quality: 'passed' }));
    expect(res.data.sku.id).toBe(sku.id);
    expect(res.data.balance).toBe(before + 12);
    const pending = await json(await req('POST', '/api/inventory/receive/scan', { warehouse_id: wh.id, code: sku.sku, qty: 3, quality: 'pending' }));
    expect(stock(sku.id, wh.id).locked).toBeGreaterThan(0);
    void pending;
    const unknown = await req('POST', '/api/inventory/receive/scan', { warehouse_id: wh.id, code: 'NOPE-123', qty: 1 });
    expect(unknown.status).toBe(400);
  });

  it('AWD tasks: list with suggestions, create, inbound receive writes AWD stock', async () => {
    const list = await json(await req('GET', '/api/inventory/awd-tasks'));
    expect(list.data.total).toBeGreaterThanOrEqual(5);
    expect(Array.isArray(list.data.suggestions)).toBe(true);
    const sku = h.db.get<{ id: number }>('SELECT id FROM skus ORDER BY id LIMIT 1')!;
    const store = h.db.get<{ id: number }>("SELECT id FROM stores WHERE code = 'US-FLAG'")!;
    const created = await json(await req('POST', '/api/inventory/awd-tasks', { store_id: store.id, type: 'inbound', items: [{ sku_id: sku.id, qty: 50 }] }));
    await req('PUT', `/api/inventory/awd-tasks/${created.data.id}/status`, { status: 'processing' });
    await req('PUT', `/api/inventory/awd-tasks/${created.data.id}/status`, { status: 'shipped', tracking_no: 'AWD-TEST' });
    const received = await json(await req('PUT', `/api/inventory/awd-tasks/${created.data.id}/status`, { status: 'received' }));
    expect(received.data.status).toBe('received');
    const awdWh = h.db.get<{ id: number }>("SELECT id FROM warehouses WHERE type = 'awd'")!;
    expect(stock(sku.id, awdWh.id).available).toBe(50);
    const invalid = await req('PUT', `/api/inventory/awd-tasks/${created.data.id}/status`, { status: 'requested' });
    expect(invalid.status).toBe(400);
  });

  it('inventory report groups by warehouse / type / category / sku and exports', async () => {
    for (const groupBy of ['warehouse', 'type', 'category', 'sku']) {
      const res = await json(await req(`GET`, `/api/inventory/report?group_by=${groupBy}&cost_method=fifo`));
      expect(res.data.rows.length).toBeGreaterThan(0);
      expect(res.data.totals.value).toBeGreaterThan(0);
      for (const r of res.data.rows) expect(r.qty).toBeGreaterThanOrEqual(0);
    }
    const csv = await req('GET', '/api/inventory/report?group_by=warehouse&export=1');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    const stockCsv = await req('GET', '/api/inventory/stock?export=1&warehouse_type=local');
    expect(stockCsv.status).toBe(200);
  });

  it('generates locations in bulk without duplicates', async () => {
    const wh = h.db.get<{ id: number }>("SELECT id FROM warehouses WHERE code = 'SZ-QH'")!;
    const first = await json(await req('POST', '/api/inventory/locations/generate', { warehouse_id: wh.id, zones: ['Z'], aisles: 2, levels: 2 }));
    expect(first.data.created).toBe(4);
    const second = await json(await req('POST', '/api/inventory/locations/generate', { warehouse_id: wh.id, zones: ['Z'], aisles: 2, levels: 2 }));
    expect(second.data.created).toBe(0);
    const list = await json(await req('GET', `/api/inventory/locations?warehouse_id=${wh.id}&zone=${encodeURIComponent('Z 区')}`));
    expect(list.data.total).toBe(4);
  });
});
