import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp, type AppHandle } from '../server/src/app.ts';
import { quoteChannel } from '../server/src/modules/logistics/routes.ts';
import { velocity } from '../server/src/modules/replenishment/routes.ts';

let h: AppHandle;
let cookie = '';
const req = (method: string, url: string, body?: unknown) =>
  h.app.request(url, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const json = async (res: Response) => {
  const value = await res.json();
  expect(res.status, JSON.stringify(value)).toBeLessThan(400);
  return value as any;
};
beforeAll(async () => {
  h = await createApp({
    dbPath: path.join(
      mkdtempSync(path.join(tmpdir(), 'olx-shipping-')),
      'test.sqlite',
    ),
    modules: [
      'system',
      'catalog',
      'sales',
      'inventory',
      'purchase',
      'logistics',
      'shipping',
      'replenishment',
    ],
    seedDemo: true,
  });
  const login = await h.app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  });
  cookie = login.headers.get('set-cookie')!.split(';')[0]!;
}, 120000);
afterAll(() => h?.close());

describe('物流、补货与发货闭环', () => {
  it('物流页面接口与发货详情能读取种子数据', async () => {
    for (const endpoint of [
      'carriers',
      'channels',
      'freight-templates',
      'first-leg-orders',
      'reconciliations',
    ]) {
      const body = await json(
        await req('GET', `/api/logistics/${endpoint}?pageSize=3`),
      );
      expect(Array.isArray(body.data.items ?? body.data)).toBe(true);
    }
    const result = await json(
      await req('GET', '/api/shipping/shipments?pageSize=3'),
    );
    expect(result.data.total).toBeGreaterThan(0);
    const detail = await json(
      await req('GET', `/api/shipping/shipments/${result.data.items[0].id}`),
    );
    expect(detail.data.items.length).toBeGreaterThan(0);
  });
  it('运费按实重和体积重较大者计算，并拒绝不支持的国家', () => {
    const channel = {
      id: 1,
      carrier_id: 1,
      name: 'test',
      code: 'T',
      kind: 'air',
      mode: 'parcel',
      regions: ['US'],
      transit_min: 7,
      transit_max: 9,
      first_weight_kg: 1,
      first_weight_fee: 20,
      continued_weight_fee: 10,
      registration_fee: 2,
      fuel_surcharge_rate: 0.1,
      volumetric_divisor: 6000,
      value_rate: 0,
      max_weight_kg: 30,
      aging_score: 90,
    };
    const result = quoteChannel(channel, {
      weight_g: 500,
      length_cm: 30,
      width_cm: 20,
      height_cm: 20,
      country: 'US',
    });
    expect(result.chargeable_kg).toBe(2);
    expect(result.total).toBe(35);
    expect(
      quoteChannel(channel, { weight_g: 500, country: 'GB' }).available,
    ).toBe(false);
  });
  it('补货建议与库存试算返回真实库存走势', async () => {
    const result = await json(
      await req(
        'GET',
        '/api/replenishment/suggestions?scope=fba&only_shortage=0',
      ),
    );
    expect(result.data.items.length).toBeGreaterThan(0);
    const s = result.data.items[0];
    const sim = await json(
      await req('POST', '/api/replenishment/simulate', {
        sku_id: s.sku_id,
        target_id: s.target_id,
        scope: 'fba',
        plan_qty: 100,
        channel: 'air',
        days: 90,
      }),
    );
    expect(sim.data.series.length).toBe(90);
    expect(sim.data.series.every((r: { stock: number }) => r.stock >= 0)).toBe(
      true,
    );
    expect(sim.data.plan.arrive_day).toBeGreaterThan(0);
  });
  it('销量窗口不重复计算边界日期', () => {
    const sales = Array.from({ length: 8 }, (_, i) => ({
      day: `2026-11-${String(22 + i).padStart(2, '0')}`,
      units: 10,
    }));
    expect(velocity(sales, '2026-11-29').d7).toBe(10);
  });
  it('FBA 发货从草稿到出库、签收，重复发货被拒绝', async () => {
    const stock = h.db.get<{
      sku_id: number;
      warehouse_id: number;
      available: number;
    }>(
      'SELECT sku_id, warehouse_id, available FROM stock WHERE available - reserved > 10 ORDER BY available DESC LIMIT 1',
    )!;
    const store = h.db.get<{ store_id: number }>(
      'SELECT store_id FROM listings WHERE sku_id = ? LIMIT 1',
      stock.sku_id,
    )!;
    const created = await json(
      await req('POST', '/api/shipping/shipments', {
        store_id: store.store_id,
        warehouse_id: stock.warehouse_id,
        destination_fc: 'LAX9',
        items: [{ sku_id: stock.sku_id, qty_planned: 2 }],
      }),
    );
    const id = created.data.id;
    // 使用真实审批接口逐级审批；无流程时直接进入装箱。
    await json(await req('POST', `/api/shipping/shipments/${id}/submit`, {}));
    const instances = h.db.all<{ id: number }>(
      "SELECT id FROM approval_instances WHERE doc_table = 'fba_shipments' AND doc_id = ? AND status = 'pending'",
      id,
    );
    for (const instance of instances) {
      for (let i = 0; i < 10; i++) {
        const task = h.db.get<{ id: number }>(
          "SELECT id FROM approval_tasks WHERE instance_id = ? AND status = 'pending' ORDER BY id LIMIT 1",
          instance.id,
        );
        if (!task) break;
        await json(
          await req('POST', `/api/system/approvals/tasks/${task.id}/decide`, {
            decision: 'approved',
          }),
        );
      }
    }
    await json(await req('POST', `/api/shipping/shipments/${id}/pack`, {}));
    await json(await req('POST', `/api/shipping/shipments/${id}/ship`, {}));
    const after = h.db.get<{ available: number }>(
      'SELECT available FROM stock WHERE sku_id = ? AND warehouse_id = ?',
      stock.sku_id,
      stock.warehouse_id,
    )!;
    expect(after.available).toBe(stock.available - 2);
    expect(
      (await req('POST', `/api/shipping/shipments/${id}/ship`, {})).status,
    ).toBe(400);
    await json(
      await req('POST', `/api/shipping/shipments/${id}/status`, {
        status: 'delivered',
      }),
    );
    expect(h.db.findById<{ status: string }>('fba_shipments', id)!.status).toBe(
      'delivered',
    );
  });
  it('计划只能转换一次，并创建目标店铺的发货单', async () => {
    const listing = h.db.get<{ sku_id: number; store_id: number }>(
      'SELECT sku_id, store_id FROM listings LIMIT 1',
    )!;
    const created = await json(
      await req('POST', '/api/replenishment/plans', {
        name: '测试计划',
        scope: 'fba',
        items: [
          { sku_id: listing.sku_id, target_id: listing.store_id, qty: 10 },
        ],
      }),
    );
    const converted = await json(
      await req(
        'POST',
        `/api/replenishment/plans/${created.data.id}/to-shipment`,
        {},
      ),
    );
    expect(converted.data.created.length).toBe(1);
    const shipment = h.db.findById<{ store_id: number }>(
      'fba_shipments',
      converted.data.created[0],
    )!;
    expect(shipment.store_id).toBe(listing.store_id);
    expect(
      (
        await req(
          'POST',
          `/api/replenishment/plans/${created.data.id}/to-shipment`,
          {},
        )
      ).status,
    ).toBe(400);
  });
});
