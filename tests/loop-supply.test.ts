import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppHandle } from '../server/src/app.ts';
import {
  postMovement,
  getStock,
  deductFifo,
} from '../server/src/modules/inventory/stock.ts';

let h: AppHandle;
let cookie = '';
let serial = 0;
const req = (method: string, url: string, body?: unknown) =>
  h.app.request(url, {
    method,
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ok = async (r: Response) => {
  const b = (await r.json()) as any;
  expect(r.status, JSON.stringify(b)).toBeLessThan(400);
  return b.data;
};
function fixture() {
  const suffix = ++serial;
  const product = h.db.insert<any>('products', {
    spu: `LOOP-SPU-${suffix}`,
    name: `循环产品${suffix}`,
  });
  const sku = h.db.insert<any>('skus', {
    product_id: product.id,
    spu: product.spu,
    sku: `LOOP-SUPPLY-${suffix}`,
    name: `供应链循环商品${suffix}`,
    unit_cost: 10,
    supplier_id: 1,
  });
  const from = h.db.insert<any>('warehouses', {
    code: `LOOP-FROM-${suffix}`,
    name: `循环调出仓${suffix}`,
    type: 'local',
  });
  const to = h.db.insert<any>('warehouses', {
    code: `LOOP-TO-${suffix}`,
    name: `循环调入仓${suffix}`,
    type: 'local',
  });
  return { sku, from, to, product };
}
function poFixture(status = 'approved') {
  const f = fixture();
  const po = h.db.insert<any>('purchase_orders', {
    po_no: `LOOP-PO-${serial}`,
    supplier_id: 1,
    warehouse_id: f.from.id,
    total_amount: 100,
    total_qty: 10,
    paid_amount: 0,
    status: 'approved',
  });
  const pr = h.db.insert<any>('payment_requests', {
    pr_no: `LOOP-PR-${serial}`,
    po_id: po.id,
    supplier_id: 1,
    amount: 60,
    status,
  });
  return { ...f, po, pr };
}
function transferFixture(qty: number) {
  const f = fixture();
  postMovement(h.db, {
    sku_id: f.sku.id,
    warehouse_id: f.from.id,
    qty: 20,
    unit_cost: 10,
    type: 'opening',
  });
  const doc = h.db.insert<any>('transfer_orders', {
    doc_no: `LOOP-TR-${serial}`,
    status: 'approved',
    from_warehouse_id: f.from.id,
    to_warehouse_id: f.to.id,
    items: [{ sku_id: f.sku.id, qty, unit_cost: 10 }],
  });
  return { ...f, doc };
}
beforeAll(async () => {
  h = await createApp({
    dbPath: ':memory:',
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

describe('供应链循环：异常操作不能损坏业务状态', () => {
  it('海外仓库存概览不会被动态详情路由吞掉', async () => {
    const result = await ok(
      await req('GET', '/api/shipping/overseas-orders/overview'),
    );
    expect(Array.isArray(result.warehouses)).toBe(true);
    expect(typeof result.in_transit_orders).toBe('number');
  });
  it('审批中的采购请款不得提前付款', async () => {
    const { pr, po } = poFixture('pending_approval');
    const res = await req(
      'POST',
      `/api/purchase/payment-requests/${pr.id}/pay`,
      {},
    );
    expect(res.status).toBe(400);
    expect(h.db.findById<any>('purchase_orders', po.id)!.paid_amount).toBe(0);
  });
  it('采购付款不得超出已审批请款金额', async () => {
    const { pr, po } = poFixture();
    const res = await req(
      'POST',
      `/api/purchase/payment-requests/${pr.id}/pay`,
      { amount: 150 },
    );
    expect(res.status).toBe(400);
    expect(h.db.findById<any>('purchase_orders', po.id)!.paid_amount).toBe(0);
  });
  it('多张已审批请款不能累计超付采购单', async () => {
    const { pr, po } = poFixture();
    await ok(
      await req('POST', `/api/purchase/payment-requests/${pr.id}/pay`, {}),
    );
    const other = h.db.insert<any>('payment_requests', {
      pr_no: `LOOP-PR-OTHER-${serial}`,
      po_id: po.id,
      supplier_id: 1,
      amount: 60,
      status: 'approved',
    });
    expect(
      (await req('POST', `/api/purchase/payment-requests/${other.id}/pay`, {}))
        .status,
    ).toBe(400);
    expect(h.db.findById<any>('purchase_orders', po.id)!.paid_amount).toBe(60);
  });
  it('FBA 修改中出现无效 SKU 时保留整张原明细', async () => {
    const { sku, from } = fixture();
    const created = await ok(
      await req('POST', '/api/shipping/shipments', {
        store_id: 1,
        warehouse_id: from.id,
        items: [{ sku_id: sku.id, qty_planned: 2 }],
      }),
    );
    const before = h.db.find<any>('fba_shipment_items', {
      where: { shipment_id: created.id },
    });
    const res = await req('PUT', `/api/shipping/shipments/${created.id}`, {
      items: [{ sku_id: 999999, qty_planned: 1 }],
    });
    expect(res.status).toBe(400);
    expect(
      h.db.find<any>('fba_shipment_items', {
        where: { shipment_id: created.id },
      }),
    ).toEqual(before);
  });
  it('调拨发出后新目标仓也显示在途数量', async () => {
    const { sku, to, doc } = transferFixture(2);
    await ok(
      await req('POST', `/api/inventory/transfer-orders/${doc.id}/ship`, {}),
    );
    expect(getStock(h.db, sku.id, to.id).in_transit).toBe(2);
  });
  it('调拨不允许收货数量超过发货数量', async () => {
    const { sku, to, doc } = transferFixture(2);
    h.db.insert('stock', { sku_id: sku.id, warehouse_id: to.id });
    await ok(
      await req('POST', `/api/inventory/transfer-orders/${doc.id}/ship`, {}),
    );
    const res = await req(
      'POST',
      `/api/inventory/transfer-orders/${doc.id}/receive`,
      { received: [{ sku_id: sku.id, qty: 5 }] },
    );
    expect(res.status).toBe(400);
    expect(getStock(h.db, sku.id, to.id).available).toBe(0);
    expect(h.db.findById<any>('transfer_orders', doc.id)!.status).toBe(
      'in_transit',
    );
  });
  it('调拨部分收货保留余量在途，第二次可收完且不能重复收货', async () => {
    const { sku, to, doc } = transferFixture(10);
    h.db.insert('stock', { sku_id: sku.id, warehouse_id: to.id });
    await ok(
      await req('POST', `/api/inventory/transfer-orders/${doc.id}/ship`, {}),
    );
    await ok(
      await req('POST', `/api/inventory/transfer-orders/${doc.id}/receive`, {
        received: [{ sku_id: sku.id, qty: 4 }],
      }),
    );
    expect(h.db.findById<any>('transfer_orders', doc.id)!.status).toBe(
      'in_transit',
    );
    expect(getStock(h.db, sku.id, to.id).in_transit).toBe(6);
    await ok(
      await req('POST', `/api/inventory/transfer-orders/${doc.id}/receive`, {
        received: [{ sku_id: sku.id, qty: 6 }],
      }),
    );
    expect(getStock(h.db, sku.id, to.id).available).toBe(10);
    expect(
      (
        await req(
          'POST',
          `/api/inventory/transfer-orders/${doc.id}/receive`,
          {},
        )
      ).status,
    ).toBe(400);
  });
  it('本地补货转采购按供应商和收货仓共同拆单', async () => {
    const { sku, from, to } = fixture();
    const plan = await ok(
      await req('POST', '/api/replenishment/plans', {
        name: '多收货仓计划',
        scope: 'local',
        items: [
          { sku_id: sku.id, target_id: from.id, qty: 3 },
          { sku_id: sku.id, target_id: to.id, qty: 4 },
        ],
      }),
    );
    const result = await ok(
      await req('POST', `/api/replenishment/plans/${plan.id}/to-purchase`, {}),
    );
    expect(result.created).toHaveLength(2);
    expect(
      result.created
        .map(
          (id: number) =>
            h.db.findById<any>('purchase_orders', id).warehouse_id,
        )
        .sort(),
    ).toEqual([from.id, to.id].sort());
  });
  it('本地仓补货计划不能误转换成 FBA 发货单', async () => {
    const { sku, from } = fixture();
    const plan = await ok(
      await req('POST', '/api/replenishment/plans', {
        name: '本地仓计划',
        scope: 'local',
        items: [{ sku_id: sku.id, target_id: from.id, qty: 3 }],
      }),
    );
    const count = h.db.count('fba_shipments');
    expect(
      (await req('POST', `/api/replenishment/plans/${plan.id}/to-shipment`, {}))
        .status,
    ).toBe(400);
    expect(h.db.count('fba_shipments')).toBe(count);
  });
  it('普通出库不消耗待质检批次的 FIFO 成本', () => {
    const { sku, from } = fixture();
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 5,
      unit_cost: 100,
      type: 'purchase_in',
      bucket: 'locked',
      occurred_at: '2026-11-01T00:00:00Z',
    });
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 5,
      unit_cost: 10,
      type: 'purchase_in',
      occurred_at: '2026-11-02T00:00:00Z',
    });
    expect(deductFifo(h.db, sku.id, from.id, 2)).toBe(20);
    expect(getStock(h.db, sku.id, from.id).locked).toBe(5);
  });
  it('仍持有库存的 SKU 不能删除成孤儿库存', async () => {
    const { sku, from } = fixture();
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 5,
      unit_cost: 10,
      type: 'opening',
    });
    expect((await req('DELETE', `/api/catalog/skus/${sku.id}`)).status).toBe(
      409,
    );
    expect(h.db.findById('skus', sku.id)).toBeTruthy();
  });
  it('残次品可通过采购退货流程实际退回供应商', async () => {
    const { sku, from } = fixture();
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 3,
      unit_cost: 10,
      type: 'damage_in',
      bucket: 'damaged',
    });
    const ret = await ok(
      await req('POST', '/api/purchase/returns', {
        supplier_id: 1,
        warehouse_id: from.id,
        items: [{ sku_id: sku.id, qty: 2 }],
        reason: '质量不合格',
      }),
    );
    await ok(
      await req('PUT', `/api/purchase/returns/${ret.id}/status`, {
        status: 'approved',
      }),
    );
    await ok(
      await req('PUT', `/api/purchase/returns/${ret.id}/status`, {
        status: 'shipped',
      }),
    );
    expect(getStock(h.db, sku.id, from.id).damaged).toBe(1);
  });
  it('审批中的采购单不得提前入库', async () => {
    const { sku, from, po } = poFixture();
    h.db.update('purchase_orders', po.id, { status: 'pending_approval' });
    const item = h.db.insert<any>('purchase_order_items', {
      po_id: po.id,
      sku_id: sku.id,
      qty: 10,
      price: 4,
    });
    expect(
      (
        await req('POST', `/api/purchase/orders/${po.id}/receive`, {
          items: [{ item_id: item.id, qty: 2 }],
        })
      ).status,
    ).toBe(400);
    expect(getStock(h.db, sku.id, from.id).available).toBe(0);
  });
  it('扫码收货必须匹配采购商品、仓库并且不超过未收数量', async () => {
    const { sku, from, to, po } = poFixture();
    const other = fixture().sku;
    const item = h.db.insert<any>('purchase_order_items', {
      po_id: po.id,
      sku_id: sku.id,
      qty: 10,
      price: 4,
    });
    for (const body of [
      { code: other.sku, warehouse_id: from.id, qty: 1 },
      { code: sku.sku, warehouse_id: to.id, qty: 1 },
      { code: sku.sku, warehouse_id: from.id, qty: 11 },
    ]) {
      expect(
        (
          await req('POST', '/api/inventory/receive/scan', {
            ...body,
            po_item_id: item.id,
          })
        ).status,
      ).toBe(400);
    }
    await ok(
      await req('POST', '/api/inventory/receive/scan', {
        code: sku.sku,
        warehouse_id: from.id,
        qty: 10,
        po_item_id: item.id,
      }),
    );
    expect(h.db.findById<any>('purchase_orders', po.id).status).toBe(
      'received',
    );
    expect(
      (
        await req('POST', '/api/inventory/receive/scan', {
          code: sku.sku,
          warehouse_id: from.id,
          qty: 1,
          po_item_id: item.id,
        })
      ).status,
    ).toBe(400);
    expect(getStock(h.db, sku.id, from.id).available).toBe(10);
  });
  it('质检前后保持实际批次成本，不重置为当前 SKU 采购价', async () => {
    const { sku, from } = fixture();
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 10,
      unit_cost: 4,
      type: 'opening',
    });
    const qc = await ok(
      await req('POST', '/api/inventory/quality-checks', {
        sku_id: sku.id,
        warehouse_id: from.id,
        qty: 4,
      }),
    );
    await ok(
      await req('POST', `/api/inventory/quality-checks/${qc.id}/finish`, {
        failed_qty: 1,
      }),
    );
    const lots = h.db.find<any>('stock_lots', {
      where: [
        { field: 'sku_id', value: sku.id },
        { field: 'qty', op: 'gt', value: 0 },
      ],
    });
    expect(lots.every((lot: any) => lot.unit_cost === 4)).toBe(true);
    expect(
      lots.reduce((sum: number, lot: any) => sum + lot.qty * lot.unit_cost, 0),
    ).toBe(40);
  });
  it('一般出库不能借用其他单据已占用的库存', () => {
    const { sku, from } = fixture();
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 10,
      unit_cost: 4,
      type: 'opening',
    });
    h.db.run(
      'UPDATE stock SET reserved=8 WHERE sku_id=? AND warehouse_id=?',
      sku.id,
      from.id,
    );
    expect(() => deductFifo(h.db, sku.id, from.id, 3)).toThrow(/库存不足/);
    expect(getStock(h.db, sku.id, from.id).available).toBe(10);
  });
  it('持有库存的产品不能通过产品删除入口绕过 SKU 保护', async () => {
    const { sku, from, product } = fixture();
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 5,
      unit_cost: 10,
      type: 'opening',
    });
    expect(
      (await req('DELETE', `/api/catalog/products/${product.id}`)).status,
    ).toBe(409);
    expect(h.db.findById('skus', sku.id)).toBeTruthy();
  });
  it('没有业务关联的新建 SKU 可以正常删除', async () => {
    const { sku } = fixture();
    expect((await req('DELETE', `/api/catalog/skus/${sku.id}`)).status).toBe(
      200,
    );
    expect(h.db.findById('skus', sku.id)).toBeUndefined();
  });
  it('无效补货商品或收货目标不会生成孤儿计划', async () => {
    const { sku, from } = fixture();
    for (const item of [
      { sku_id: 999999, target_id: from.id, qty: 2 },
      { sku_id: sku.id, target_id: 999999, qty: 2 },
    ])
      expect(
        (
          await req('POST', '/api/replenishment/plans', {
            name: '非法计划',
            scope: 'local',
            items: [item],
          })
        ).status,
      ).toBe(400);
  });
  it('采购待检收货会生成质检单，质检后更新可用库存和采购品质数量', async () => {
    const { sku, from, po } = poFixture();
    const item = h.db.insert<any>('purchase_order_items', {
      po_id: po.id,
      sku_id: sku.id,
      qty: 10,
      price: 4,
    });
    await ok(
      await req('POST', `/api/purchase/orders/${po.id}/receive`, {
        items: [{ item_id: item.id, qty: 10, quality: 'pending' }],
      }),
    );
    const qc = h.db.findOne<any>('quality_checks', {
      source_type: 'purchase_order_item',
      source_id: item.id,
    });
    expect(qc).toBeTruthy();
    await ok(
      await req('POST', `/api/inventory/quality-checks/${qc.id}/finish`, {
        failed_qty: 2,
      }),
    );
    expect(getStock(h.db, sku.id, from.id)).toMatchObject({
      available: 8,
      locked: 0,
      damaged: 2,
    });
    expect(h.db.findById<any>('purchase_order_items', item.id)).toMatchObject({
      received_qty: 10,
      qualified_qty: 8,
      defective_qty: 2,
    });
  });
  it('关联采购单的扫码收货使用采购行单价，待检也能完成质检', async () => {
    const { sku, from, po } = poFixture();
    const item = h.db.insert<any>('purchase_order_items', {
      po_id: po.id,
      sku_id: sku.id,
      qty: 10,
      price: 4,
    });
    await ok(
      await req('POST', '/api/inventory/receive/scan', {
        warehouse_id: from.id,
        code: sku.sku,
        qty: 10,
        quality: 'pending',
        po_item_id: item.id,
      }),
    );
    const qc = h.db.findOne<any>('quality_checks', {
      source_type: 'purchase_order_item',
      source_id: item.id,
    });
    await ok(
      await req('POST', `/api/inventory/quality-checks/${qc.id}/finish`, {
        failed_qty: 0,
      }),
    );
    expect(
      h.db.findOne<any>('stock_lots', { sku_id: sku.id, bucket: 'available' })
        .unit_cost,
    ).toBe(4);
  });
  it('FBA 分 SKU 部分发货允许未发 SKU 为零并保存实际FIFO成本', async () => {
    const { sku, from } = fixture();
    const other = fixture().sku;
    for (const k of [sku, other])
      postMovement(h.db, {
        sku_id: k.id,
        warehouse_id: from.id,
        qty: 10,
        unit_cost: 4,
        type: 'opening',
      });
    const order = await ok(
      await req('POST', '/api/shipping/shipments', {
        store_id: 1,
        warehouse_id: from.id,
        items: [
          { sku_id: sku.id, qty_planned: 2 },
          { sku_id: other.id, qty_planned: 2 },
        ],
      }),
    );
    h.db.update('fba_shipments', order.id, { status: 'packing' });
    await ok(await req('POST', `/api/shipping/shipments/${order.id}/pack`, {}));
    await ok(
      await req('POST', `/api/shipping/shipments/${order.id}/ship`, {
        shipped: [{ sku_id: sku.id, qty: 2 }],
      }),
    );
    expect(getStock(h.db, sku.id, from.id)).toMatchObject({
      available: 8,
      reserved: 0,
    });
    expect(getStock(h.db, other.id, from.id)).toMatchObject({
      available: 10,
      reserved: 0,
    });
    expect(
      h.db.findOne<any>('fba_shipment_items', {
        shipment_id: order.id,
        sku_id: sku.id,
      }).unit_cost,
    ).toBe(4);
  });
  it('海外仓补货可转备货单并分批收完，成本从源仓实际批次带入', async () => {
    const { sku, from, to } = fixture();
    h.db.update('warehouses', to.id, { type: 'overseas' });
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 20,
      unit_cost: 4,
      type: 'opening',
    });
    const plan = await ok(
      await req('POST', '/api/replenishment/plans', {
        name: '海外仓补货闭环',
        scope: 'overseas',
        items: [{ sku_id: sku.id, target_id: to.id, qty: 10 }],
      }),
    );
    const converted = await ok(
      await req('POST', `/api/replenishment/plans/${plan.id}/to-overseas`, {
        source_warehouse_id: from.id,
      }),
    );
    expect(converted.created).toHaveLength(1);
    const id = converted.created[0];
    h.db.update('overseas_stocking_orders', id, { status: 'approved' });
    await ok(await req('POST', `/api/shipping/overseas-orders/${id}/pack`, {}));
    await ok(await req('POST', `/api/shipping/overseas-orders/${id}/ship`, {}));
    await ok(
      await req('POST', `/api/shipping/overseas-orders/${id}/receive`, {
        received: [{ sku_id: sku.id, qty: 4 }],
      }),
    );
    expect(h.db.findById<any>('overseas_stocking_orders', id).status).toBe(
      'in_transit',
    );
    expect(getStock(h.db, sku.id, to.id)).toMatchObject({
      available: 4,
      in_transit: 6,
    });
    await ok(
      await req('POST', `/api/shipping/overseas-orders/${id}/receive`, {}),
    );
    expect(getStock(h.db, sku.id, to.id)).toMatchObject({
      available: 10,
      in_transit: 0,
    });
    expect(
      h.db.findOne<any>('stock_lots', { sku_id: sku.id, warehouse_id: to.id })
        .unit_cost,
    ).toBe(4);
    expect(
      (await req('POST', `/api/replenishment/plans/${plan.id}/to-overseas`, {}))
        .status,
    ).toBe(400);
  });
  it('分类关键词筛选有实际结果，三层后代不能被设置为祖先的上级', async () => {
    const a = await ok(
      await req('POST', '/api/catalog/categories', {
        name: '循环分类根',
        key: 'loop-root',
      }),
    );
    const b = await ok(
      await req('POST', '/api/catalog/categories', {
        name: '循环分类中',
        parent_id: a.id,
        key: 'loop-middle',
      }),
    );
    const c = await ok(
      await req('POST', '/api/catalog/categories', {
        name: '循环分类叶',
        parent_id: b.id,
        key: 'loop-leaf',
      }),
    );
    const rows = await ok(
      await req('GET', '/api/catalog/categories?flat=1&keyword=loop-leaf'),
    );
    expect(rows.map((r: any) => r.id)).toEqual([c.id]);
    expect(
      (await req('PUT', `/api/catalog/categories/${a.id}`, { parent_id: c.id }))
        .status,
    ).toBe(400);
    await ok(
      await req('PUT', `/api/catalog/categories/${b.id}`, { parent_id: null }),
    );
    expect(h.db.findById<any>('categories', c.id).path).toBe(`${b.id}/${c.id}`);
  });
  it('SKU 更换产品时同步 SPU，不能移动到不存在的产品', async () => {
    const { sku } = fixture();
    const other = fixture().product;
    await ok(
      await req('PUT', `/api/catalog/skus/${sku.id}`, {
        product_id: other.id,
        spu: '错误SPU',
      }),
    );
    expect(h.db.findById<any>('skus', sku.id)).toMatchObject({
      product_id: other.id,
      spu: other.spu,
    });
    expect(
      (await req('PUT', `/api/catalog/skus/${sku.id}`, { product_id: 999999 }))
        .status,
    ).toBe(400);
  });
  it('运费模板实际应用国家重量规则、折扣与附加费，并保留原报价', async () => {
    const carrier = h.db.insert<any>('carriers', {
      code: 'LOOP-CARRIER',
      name: '循环物流商',
    });
    const channel = h.db.insert<any>('shipping_channels', {
      carrier_id: carrier.id,
      name: '循环渠道',
      first_weight_fee: 20,
      continued_weight_fee: 0,
    });
    const template = await ok(
      await req('POST', '/api/logistics/freight-templates', {
        name: '循环运费规则',
        channel_id: channel.id,
        rules: [
          { countries: ['US'], max_weight_kg: 1, discount: 0.1, surcharge: 5 },
        ],
      }),
    );
    const priced = await ok(
      await req('POST', '/api/logistics/trial', {
        weight_g: 500,
        country: 'US',
        template_id: template.id,
        save: false,
      }),
    );
    expect(priced.results).toHaveLength(1);
    expect(priced.results[0]).toMatchObject({
      total: 23,
      original_total: 20,
      template_name: '循环运费规则',
      available: true,
    });
    const excluded = await ok(
      await req('POST', '/api/logistics/trial', {
        weight_g: 2000,
        country: 'US',
        template_id: template.id,
        save: false,
      }),
    );
    expect(excluded.results[0]).toMatchObject({
      available: false,
      reason: '模板无匹配的国家或重量规则',
    });
    expect(
      (
        await req('PUT', `/api/logistics/freight-templates/${template.id}`, {
          rules: [{ discount: 1.1 }],
        })
      ).status,
    ).toBe(400);
    await ok(
      await req('PUT', `/api/logistics/freight-templates/${template.id}`, {
        enabled: false,
      }),
    );
    expect(
      (
        await req('POST', '/api/logistics/trial', {
          weight_g: 500,
          template_id: template.id,
        })
      ).status,
    ).toBe(400);
  });
  it('头程报价对未发货计划按计划数量汇总实重、体积重和单据成本', async () => {
    const { sku, from } = fixture();
    h.db.update('skus', sku.id, {
      weight_g: 100,
      length_cm: 50,
      width_cm: 40,
      height_cm: 30,
      unit_cost: 999,
    });
    const shipment = h.db.insert<any>('fba_shipments', {
      shipment_no: `LOOP-QUOTE-${serial}`,
      warehouse_id: from.id,
      store_id: 1,
      status: 'draft',
    });
    h.db.insert('fba_shipment_items', {
      shipment_id: shipment.id,
      sku_id: sku.id,
      qty_planned: 2,
      qty_shipped: 0,
      unit_cost: 10,
    });
    const carrier = h.db.insert<any>('carriers', {
      code: `LOOP-FL-${serial}`,
      name: '循环头程',
      type: 'first_leg',
    });
    const channel = h.db.insert<any>('shipping_channels', {
      carrier_id: carrier.id,
      name: '循环体积渠道',
      mode: 'first_leg',
      volumetric_divisor: 6000,
      max_weight_kg: 100,
      first_weight_fee: 5,
      continued_weight_fee: 2,
    });
    const quote = await ok(
      await req('POST', '/api/logistics/first-leg-orders/quote', {
        shipment_id: shipment.id,
      }),
    );
    expect(quote).toMatchObject({
      weight_g: 200,
      volumetric_hint_kg: 20,
      declared_value: 20,
    });
    expect(
      quote.results.find((r: any) => r.channel.id === channel.id),
    ).toMatchObject({ chargeable_kg: 20, volumetric_kg: 20 });
    expect(
      (
        await req('POST', '/api/logistics/first-leg-orders/quote', {
          shipment_id: 999999,
        })
      ).status,
    ).toBe(404);
  });

  it('FBA 补货建议按选定店铺过滤，不串入其他店铺目标', async () => {
    const stores = h.db.all<{ store_id: number }>(
      `SELECT DISTINCT l.store_id FROM listings l JOIN stores s ON s.id=l.store_id WHERE s.platform='amazon' ORDER BY l.store_id`,
    );
    expect(stores.length).toBeGreaterThan(1);
    for (const { store_id } of stores.slice(0, 2)) {
      const result = await ok(
        await req(
          'GET',
          `/api/replenishment/suggestions?scope=fba&only_shortage=0&store_id=${store_id}`,
        ),
      );
      expect(result.items.length).toBeGreaterThan(0);
      expect(result.items.every((r: any) => r.target_id === store_id)).toBe(
        true,
      );
    }
  });
  it('已取消盘点单不能通过录入数量复活', async () => {
    const { sku, from } = fixture();
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 10,
      unit_cost: 10,
      type: 'opening',
    });
    const doc = await ok(
      await req('POST', '/api/inventory/stocktaking-orders', {
        warehouse_id: from.id,
      }),
    );
    await ok(
      await req(
        'POST',
        `/api/inventory/stocktaking-orders/${doc.id}/cancel`,
        {},
      ),
    );
    expect(
      (
        await req('PUT', `/api/inventory/stocktaking-orders/${doc.id}`, {
          counted: [{ sku_id: sku.id, counted_qty: 9 }],
        })
      ).status,
    ).toBe(400);
    expect(h.db.findById<any>('stocktaking_orders', doc.id).status).toBe(
      'cancelled',
    );
  });
  it('盘点快照后有库存移动时不能用旧快照差异再次调账', async () => {
    const { sku, from } = fixture();
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 10,
      unit_cost: 10,
      type: 'opening',
    });
    const doc = await ok(
      await req('POST', '/api/inventory/stocktaking-orders', {
        warehouse_id: from.id,
      }),
    );
    await ok(
      await req('PUT', `/api/inventory/stocktaking-orders/${doc.id}`, {
        counted: [{ sku_id: sku.id, counted_qty: 8 }],
      }),
    );
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: -2,
      type: 'outbound',
    });
    expect(
      (
        await req(
          'POST',
          `/api/inventory/stocktaking-orders/${doc.id}/complete`,
          {},
        )
      ).status,
    ).toBe(400);
    expect(getStock(h.db, sku.id, from.id).available).toBe(8);
    expect(h.db.findById<any>('stocktaking_orders', doc.id).status).toBe(
      'counting',
    );
  });
  it('总量盘亏不能把待检库存扣成负数可用库存', async () => {
    const { sku, from } = fixture();
    postMovement(h.db, {
      sku_id: sku.id,
      warehouse_id: from.id,
      qty: 5,
      unit_cost: 10,
      type: 'opening',
      bucket: 'locked',
    });
    const doc = await ok(
      await req('POST', '/api/inventory/stocktaking-orders', {
        warehouse_id: from.id,
      }),
    );
    await ok(
      await req('PUT', `/api/inventory/stocktaking-orders/${doc.id}`, {
        counted: [{ sku_id: sku.id, counted_qty: 0 }],
      }),
    );
    expect(
      (
        await req(
          'POST',
          `/api/inventory/stocktaking-orders/${doc.id}/complete`,
          {},
        )
      ).status,
    ).toBe(409);
    expect(getStock(h.db, sku.id, from.id)).toMatchObject({
      available: 0,
      locked: 5,
    });
  });
});
