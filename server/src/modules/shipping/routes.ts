import { safeSort } from '../../lib/resource.ts';
/**
 * 发货：FBA 发货单（装箱 → 发货出库 → 签收，报关资料导出，头程费用分摊）与海外仓备货单.
 * Mounted at /api/shipping.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import {
  badRequest,
  idParam,
  listQuery,
  notFound,
  ok,
  paged,
  parseBody,
  parseQuery,
  requirePerm,
} from '../../lib/http.ts';
import type { AppEnv } from '../../lib/http.ts';
import type { Db } from '../../db/db.ts';
import { exportData } from '../../core/transfer.ts';
import { maybeJson } from '../../lib/json.ts';
import { nextNo } from '../../db/seed.ts';
import {
  latestForDoc,
  onApprovalFinal,
  submitApproval,
} from '../../lib/approvals.ts';
import { postMovement, postMovements, reserve } from '../inventory/stock.ts';
import { generateTracking } from '../logistics/routes.ts';

const routes = new Hono<AppEnv>();

export const SHIP_STATUS: Record<string, string> = {
  draft: '草稿',
  pending_approval: '审批中',
  packing: '装箱中',
  label_created: '已生成标签',
  in_transit: '运输中',
  checked_in: '已到仓',
  delivered: '已签收',
  closed: '已关闭',
  cancelled: '已取消',
  rejected: '已驳回',
};
const SHIP_FLOW: Record<string, string[]> = {
  draft: ['pending_approval', 'packing', 'cancelled'],
  pending_approval: ['packing', 'rejected', 'cancelled'],
  packing: ['label_created', 'cancelled'],
  label_created: ['in_transit', 'cancelled'],
  in_transit: ['checked_in', 'delivered'],
  checked_in: ['delivered'],
  delivered: ['closed'],
  closed: [],
  cancelled: [],
  rejected: ['cancelled'],
};
export const OS_STATUS: Record<string, string> = {
  draft: '草稿',
  pending_approval: '审批中',
  approved: '已审批',
  packing: '装箱中',
  in_transit: '运输中',
  received: '已签收',
  cancelled: '已取消',
  rejected: '已驳回',
};
const OS_FLOW: Record<string, string[]> = {
  draft: ['pending_approval', 'approved', 'cancelled'],
  pending_approval: ['approved', 'rejected', 'cancelled'],
  approved: ['packing'],
  packing: ['in_transit', 'cancelled'],
  in_transit: ['received'],
  received: [],
  cancelled: [],
  rejected: ['cancelled'],
};

const round2 = (v: number) => Math.round(v * 100) / 100;
const log = (
  db: Db,
  refType: string,
  refId: number,
  action: string,
  detail: string,
  userId: number | null,
) =>
  db.insert('shipping_events', {
    ref_type: refType,
    ref_id: refId,
    action,
    detail,
    created_by: userId,
  });

const SHIP_SELECT = `SELECT f.*, st.name AS store_name, st.marketplace, st.currency, w.name AS warehouse_name, u.name AS creator_name FROM fba_shipments f JOIN stores st ON st.id = f.store_id JOIN warehouses w ON w.id = f.warehouse_id LEFT JOIN users u ON u.id = f.created_by`;

interface ShipItem {
  shipment_id: number;
  sku_id: number;
  fnsku: string | null;
  qty_planned: number;
  qty_shipped: number;
  qty_received: number;
  qty_damaged: number;
  unit_cost: number;
  allocated_cost: number;
  box_no: number;
  sku?: string;
  sku_name?: string;
  weight_g?: number;
  available?: number;
  fnsku_listing?: string | null;
}

const shipItems = (db: Db, id: number): ShipItem[] =>
  db
    .all<ShipItem>(
      'SELECT i.*, k.sku, k.name AS sku_name, k.weight_g FROM fba_shipment_items i JOIN skus k ON k.id = i.sku_id WHERE i.shipment_id = ? ORDER BY i.id',
      id,
    )
    .map((it) => ({
      ...it,
      available:
        db.get<{ available: number }>(
          'SELECT available FROM stock WHERE sku_id = ? AND warehouse_id = (SELECT warehouse_id FROM fba_shipments WHERE id = ?)',
          it.sku_id,
          id,
        )?.available ?? 0,
    }));

const shipOut = (db: Db, row: Record<string, unknown>) => ({
  ...row,
  address_json: maybeJson(row.address_json, {}),
  items: shipItems(db, row.id as number),
  totals: {
    planned: shipItems(db, row.id as number).reduce(
      (a, i) => a + i.qty_planned,
      0,
    ),
    shipped: shipItems(db, row.id as number).reduce(
      (a, i) => a + i.qty_shipped,
      0,
    ),
    received: shipItems(db, row.id as number).reduce(
      (a, i) => a + i.qty_received,
      0,
    ),
  },
});

// ── FBA shipments ────────────────────────────────────────────────────────

routes.get('/shipments', requirePerm('supply:shipment:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(
    c,
    z.object({
      keyword: z.string().optional(),
      status: z.string().optional(),
      store_id: z.coerce.number().optional(),
      warehouse_id: z.coerce.number().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
    }),
  );
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword)
    (parts.push(
      '(f.shipment_no LIKE ? OR f.shipment_id LIKE ? OR f.tracking_no LIKE ? OR EXISTS (SELECT 1 FROM fba_shipment_items i JOIN skus k ON k.id = i.sku_id WHERE i.shipment_id = f.id AND (k.sku LIKE ? OR k.name LIKE ?)))',
    ),
      params.push(
        `%${q.keyword}%`,
        `%${q.keyword}%`,
        `%${q.keyword}%`,
        `%${q.keyword}%`,
        `%${q.keyword}%`,
      ));
  if (q.status) (parts.push('f.status = ?'), params.push(q.status));
  if (q.store_id) (parts.push('f.store_id = ?'), params.push(q.store_id));
  if (q.warehouse_id)
    (parts.push('f.warehouse_id = ?'), params.push(q.warehouse_id));
  if (q.from)
    (parts.push('f.created_at >= ?'), params.push(`${q.from}T00:00:00`));
  if (q.to) (parts.push('f.created_at <= ?'), params.push(`${q.to}T23:59:59`));
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  if (c.req.query('export')) {
    const rows = db
      .all(`${SHIP_SELECT}${where} ORDER BY f.id DESC`, ...params)
      .flatMap((f) =>
        shipItems(db, f.id).map((it) => ({
          shipment_no: f.shipment_no,
          status: f.status,
          store_name: f.store_name,
          warehouse_name: f.warehouse_name,
          destination_fc: f.destination_fc,
          sku: it.sku,
          sku_name: it.sku_name,
          fnsku: it.fnsku,
          qty_planned: it.qty_planned,
          qty_shipped: it.qty_shipped,
          qty_received: it.qty_received,
          qty_damaged: it.qty_damaged,
          unit_cost: it.unit_cost,
          allocated_cost: it.allocated_cost,
          boxes: f.boxes,
          total_weight_kg: f.total_weight_kg,
          freight_cost: f.freight_cost,
          tracking_no: f.tracking_no,
          shipped_at: f.shipped_at,
          delivered_at: f.delivered_at,
        })),
      );
    return exportData(c, {
      filename: 'fba-shipments',
      columns: [
        'shipment_no',
        'status',
        'store_name',
        'warehouse_name',
        'destination_fc',
        'sku',
        'sku_name',
        'fnsku',
        'qty_planned',
        'qty_shipped',
        'qty_received',
        'qty_damaged',
        'unit_cost',
        'allocated_cost',
        'boxes',
        'total_weight_kg',
        'freight_cost',
        'tracking_no',
        'shipped_at',
        'delivered_at',
      ],
      labels: [
        '发货单号',
        '状态',
        '店铺',
        '发货仓',
        '目的 FC',
        'SKU',
        '名称',
        'FNSKU',
        '计划数量',
        '发货数量',
        '签收数量',
        '破损',
        '单位成本',
        '分摊头程',
        '箱数',
        '总重量(kg)',
        '头程费用',
        '跟踪号',
        '发货时间',
        '签收时间',
      ],
      rows,
    });
  }
  const total = db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM fba_shipments f JOIN stores st ON st.id = f.store_id JOIN warehouses w ON w.id = f.warehouse_id${where}`,
    ...params,
  )!.n;
  const items = db
    .all(
      `${SHIP_SELECT}${where} ORDER BY ${safeSort(db, 'fba_shipments', 'f', sort)} LIMIT ? OFFSET ?`,
      ...params,
      pageSize,
      (page - 1) * pageSize,
    )
    .map((f) => ({
      ...f,
      items: shipItems(db, f.id).map((it) => ({
        sku: it.sku,
        qty_planned: it.qty_planned,
        qty_shipped: it.qty_shipped,
      })),
      skus_summary: shipItems(db, f.id)
        .slice(0, 4)
        .map((it) => it.sku)
        .join(', '),
    }));
  const counts = db.all<{ status: string; n: number }>(
    'SELECT status, COUNT(*) AS n FROM fba_shipments GROUP BY status',
  );
  const inTransit = db.get<{ n: number; w: number }>(
    "SELECT COUNT(*) AS n, COALESCE(SUM(total_weight_kg),0) AS w FROM fba_shipments WHERE status IN ('in_transit','checked_in')",
  )!;
  return paged(
    c,
    { items, total, page, pageSize },
    {
      summary: {
        by_status: Object.fromEntries(counts.map((r) => [r.status, r.n])),
        in_transit: inTransit.n,
        in_transit_weight: inTransit.w,
        freight_total: db.get<{ v: number }>(
          "SELECT COALESCE(SUM(freight_cost),0) AS v FROM fba_shipments WHERE status <> 'cancelled'",
        )!.v,
      },
    },
  );
});

routes.get('/shipments/:id', requirePerm('supply:shipment:read'), (c) => {
  const db = c.get('db');
  const row = db.get<Record<string, unknown>>(
    `${SHIP_SELECT} WHERE f.id = ?`,
    idParam(c),
  );
  if (!row) throw notFound('发货单不存在');
  const movements = db.all(
    'SELECT m.*, k.sku, u.name AS operator_name FROM stock_movements m JOIN skus k ON k.id = m.sku_id LEFT JOIN users u ON u.id = m.created_by WHERE m.ref_type = ? AND m.ref_id = ? ORDER BY m.id',
    'fba_shipments',
    String(row.id),
  );
  const events = db.all(
    'SELECT e.*, u.name AS user_name FROM shipping_events e LEFT JOIN users u ON u.id = e.created_by WHERE e.ref_type = ? AND e.ref_id = ? ORDER BY e.id',
    'fba_shipments',
    row.id,
  );
  const firstLeg = db.has('first_leg_orders')
    ? db.all(
        "SELECT id, order_no, status, channel_id, estimated_cost, actual_cost, tracking_no, allocated FROM first_leg_orders WHERE shipment_id = ? AND shipment_type = 'fba'",
        row.id,
      )
    : [];
  const tracking = row.tracking_no
    ? db.all(
        'SELECT * FROM tracking_events WHERE tracking_no = ? ORDER BY occurred_at',
        row.tracking_no,
      )
    : [];
  return ok(c, {
    ...shipOut(db, row),
    movements,
    events,
    first_leg: firstLeg.map((f) => ({
      ...f,
      carrier_name: db.get<{ name: string }>(
        'SELECT name FROM carriers WHERE id = (SELECT carrier_id FROM first_leg_orders WHERE id = ?)',
        f.id,
      )?.name,
    })),
    tracking,
    approval: latestForDoc(db, 'fba_shipments', row.id as number),
  });
});

const itemInput = z.object({
  sku_id: z.number(),
  qty_planned: z.number().positive(),
  box_no: z.number().int().min(1).default(1),
});
const shipBody = z.object({
  store_id: z.number(),
  warehouse_id: z.number(),
  destination_fc: z.string().optional(),
  destination_name: z.string().optional(),
  address_json: z.record(z.string(), z.unknown()).optional(),
  channel_id: z.number().nullable().optional(),
  carrier_name: z.string().optional(),
  boxes: z.number().int().min(1).default(1),
  declared_value: z.number().default(0),
  freight_cost: z.number().default(0),
  vat_no: z.string().optional(),
  is_factory_direct: z.boolean().optional(),
  transparency: z.boolean().optional(),
  remarks: z.string().optional(),
  items: z
    .array(itemInput)
    .min(1)
    .refine(
      (items) => new Set(items.map((i) => i.sku_id)).size === items.length,
      '同一 SKU 只能添加一次',
    ),
});

routes.post('/shipments', requirePerm('supply:shipment:write'), async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const body = await parseBody(c, shipBody);
  if (!db.findById('stores', body.store_id)) throw badRequest('店铺不存在');
  if (!db.findById('warehouses', body.warehouse_id))
    throw badRequest('仓库不存在');
  const rows: Record<string, unknown>[] = [];
  for (const it of body.items) {
    const sku = db.findById<{
      id: number;
      unit_cost: number;
      weight_g: number;
    }>('skus', it.sku_id);
    if (!sku) throw badRequest(`SKU#${it.sku_id} 不存在`);
    const fnsku =
      db.get<{ fnsku: string | null }>(
        'SELECT fnsku FROM listings WHERE sku_id = ? AND store_id = ? LIMIT 1',
        it.sku_id,
        body.store_id,
      )?.fnsku ?? null;
    rows.push({
      sku_id: it.sku_id,
      fnsku,
      qty_planned: it.qty_planned,
      unit_cost: sku.unit_cost,
      box_no: it.box_no,
    });
  }
  const weight =
    body.items.reduce(
      (a, it) =>
        a +
        it.qty_planned *
          (db.get<{ weight_g: number }>(
            'SELECT weight_g FROM skus WHERE id = ?',
            it.sku_id,
          )?.weight_g ?? 0),
      0,
    ) / 1000;
  const shipment = db.insert<{ id: number }>('fba_shipments', {
    shipment_no: nextNo(db, 'shipment', 'FBA'),
    store_id: body.store_id,
    warehouse_id: body.warehouse_id,
    destination_fc: body.destination_fc ?? null,
    destination_name: body.destination_name ?? null,
    address_json: body.address_json ?? {},
    channel_id: body.channel_id ?? null,
    carrier_name: body.carrier_name ?? null,
    boxes: body.boxes,
    total_weight_kg: round2(weight),
    declared_value: body.declared_value,
    freight_cost: body.freight_cost,
    vat_no: body.vat_no ?? null,
    is_factory_direct: body.is_factory_direct ?? false,
    transparency: body.transparency ?? false,
    status: 'draft',
    created_by: user.id,
    remarks: body.remarks ?? null,
  });
  db.insertMany(
    'fba_shipment_items',
    rows.map((r) => ({ ...r, shipment_id: shipment.id })),
  );
  log(
    db,
    'fba_shipments',
    shipment.id,
    'create',
    `创建发货单，${rows.length} 个 SKU，${rows.reduce((a, r) => a + Number(r.qty_planned), 0)} 件`,
    user.id,
  );
  return ok(c, db.get(`${SHIP_SELECT} WHERE f.id = ?`, shipment.id), 201);
});

routes.put(
  '/shipments/:id',
  requirePerm('supply:shipment:write'),
  async (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const row = db.findById<{ status: string }>('fba_shipments', id);
    if (!row) throw notFound('发货单不存在');
    if (!['draft', 'rejected'].includes(row.status))
      throw badRequest('只有草稿 / 已驳回的发货单可以修改');
    const body = await parseBody(c, shipBody.partial());
    if (body.store_id !== undefined && !db.findById('stores', body.store_id))
      throw badRequest('店铺不存在');
    if (
      body.warehouse_id !== undefined &&
      !db.findById('warehouses', body.warehouse_id)
    )
      throw badRequest('仓库不存在');
    if (body.items?.some((it) => !db.findById('skus', it.sku_id)))
      throw badRequest('SKU 不存在');
    return db.tx(() => {
      if (body.items) {
        db.run('DELETE FROM fba_shipment_items WHERE shipment_id = ?', id);
        for (const it of body.items) {
          const sku = db.findById<{ unit_cost: number }>('skus', it.sku_id);
          if (!sku) throw badRequest(`SKU#${it.sku_id} 不存在`);
          db.insert('fba_shipment_items', {
            shipment_id: id,
            sku_id: it.sku_id,
            qty_planned: it.qty_planned,
            unit_cost: sku.unit_cost,
            box_no: it.box_no,
          });
        }
      }
      db.update('fba_shipments', id, {
        ...Object.fromEntries(
          Object.entries(body).filter(([k]) => k !== 'items'),
        ),
        status: 'draft',
      });
      return ok(c, shipOut(db, db.get(`${SHIP_SELECT} WHERE f.id = ?`, id)!));
    });
  },
);

routes.delete('/shipments/:id', requirePerm('supply:shipment:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.findById<{ status: string }>('fba_shipments', id);
  if (!row) throw notFound('发货单不存在');
  if (!['draft', 'cancelled', 'rejected'].includes(row.status))
    throw badRequest('只有草稿 / 已取消的发货单可以删除');
  db.run('DELETE FROM fba_shipment_items WHERE shipment_id = ?', id);
  db.delete('fba_shipments', id);
  return ok(c, null);
});

/** 提交：有审批流则进入审批，否则进入装箱 */
routes.post(
  '/shipments/:id/submit',
  requirePerm('supply:shipment:write'),
  (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const row = db.get<{
      id: number;
      shipment_no: string;
      status: string;
      store_name: string;
      total_weight_kg: number;
    }>(`${SHIP_SELECT} WHERE f.id = ?`, idParam(c));
    if (!row) throw notFound('发货单不存在');
    if (!['draft', 'rejected'].includes(row.status))
      throw badRequest('只有草稿 / 已驳回的发货单可以提交');
    const instanceId = submitApproval(db, user, {
      docType: 'shipment',
      docTable: 'fba_shipments',
      docId: row.id,
      docNo: row.shipment_no,
      title: `FBA 发货单 ${row.shipment_no} · ${row.store_name}`,
      summary: {
        store: row.store_name,
        weight_kg: row.total_weight_kg,
        skus: shipItems(db, row.id).length,
      },
    });
    if (instanceId) {
      db.update('fba_shipments', row.id, {
        status: 'pending_approval',
        approval_id: instanceId,
      });
      log(
        db,
        'fba_shipments',
        row.id,
        'submit',
        `提交审批 #${instanceId}`,
        user.id,
      );
      return ok(c, { status: 'pending_approval' });
    }
    db.update('fba_shipments', row.id, { status: 'packing' });
    log(db, 'fba_shipments', row.id, 'submit', '无审批流，进入装箱', user.id);
    return ok(c, { status: 'packing' });
  },
);

onApprovalFinal('shipment', ({ db, instance, approved }) => {
  if (!instance.doc_id) return;
  db.update('fba_shipments', instance.doc_id, {
    status: approved ? 'packing' : 'rejected',
  });
  log(
    db,
    'fba_shipments',
    instance.doc_id,
    'approve',
    approved ? `审批通过 #${instance.id}` : `审批驳回 #${instance.id}`,
    instance.initiator_id ?? null,
  );
});

/** 装箱：锁定（占用）发货仓库存 */
routes.post(
  '/shipments/:id/pack',
  requirePerm('supply:shipment:write'),
  async (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const row = db.get<{ id: number; status: string; warehouse_id: number }>(
      `${SHIP_SELECT} WHERE f.id = ?`,
      id,
    );
    if (!row) throw notFound('发货单不存在');
    if (row.status !== 'packing')
      throw badRequest('只有待装箱的发货单可以装箱');
    const items = shipItems(db, id);
    for (const it of items)
      if (
        (it.available ?? 0) -
          (db.get<{ reserved: number }>(
            'SELECT reserved FROM stock WHERE sku_id = ? AND warehouse_id = ?',
            it.sku_id,
            row.warehouse_id,
          )?.reserved ?? 0) <
        it.qty_planned
      )
        throw badRequest(
          `库存不足：${it.sku} 可用 ${it.available}，需要 ${it.qty_planned}`,
        );
    for (const it of items)
      reserve(db, it.sku_id, row.warehouse_id, it.qty_planned, 1);
    db.update('fba_shipments', id, { status: 'label_created' });
    log(
      db,
      'fba_shipments',
      id,
      'pack',
      `装箱完成，占用库存 ${items.reduce((a, i) => a + i.qty_planned, 0)} 件`,
      c.get('user').id,
    );
    return ok(c, {
      status: 'label_created',
      boxes: db.findById<{ boxes: number }>('fba_shipments', id)!.boxes,
      labels: items.map((it) => ({
        sku: it.sku,
        fnsku: it.fnsku,
        qty: it.qty_planned,
        box: it.box_no,
      })),
    });
  },
);

/** 发货：库存 shipment_out 出库，生成跟踪号与轨迹，listing 在途量由日度同步更新 */
routes.post(
  '/shipments/:id/ship',
  requirePerm('supply:shipment:write'),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = idParam(c);
    const row = db.get<Record<string, unknown>>(
      `${SHIP_SELECT} WHERE f.id = ?`,
      id,
    );
    if (!row) throw notFound('发货单不存在');
    if (row.status !== 'label_created')
      throw badRequest('只有已生成标签的发货单可以发货');
    const body = await parseBody(
      c,
      z
        .object({
          tracking_no: z.string().optional(),
          shipped: z
            .array(z.object({ sku_id: z.number(), qty: z.number().positive() }))
            .optional(),
          freight_cost: z.number().optional(),
        })
        .optional(),
    );
    const at = new Date().toISOString();
    const items = shipItems(db, id);
    if (
      body?.shipped &&
      (new Set(body.shipped.map((r) => r.sku_id)).size !==
        body.shipped.length ||
        body.shipped.some((r) => !items.some((i) => i.sku_id === r.sku_id)))
    )
      throw badRequest('发货明细含重复或不属于本单的 SKU');
    for (const item of items) {
      const quantity =
        body?.shipped?.find((r) => r.sku_id === item.sku_id)?.qty ??
        (body?.shipped ? 0 : item.qty_planned);
      const stock = db.get<{ available: number; reserved: number }>(
        'SELECT available,reserved FROM stock WHERE sku_id=? AND warehouse_id=?',
        item.sku_id,
        row.warehouse_id,
      );
      if (
        !stock ||
        quantity > stock.available - stock.reserved + item.qty_planned
      )
        throw badRequest('实际发货数量超过本单可用库存');
    }
    const shippedQty = new Map(
      (
        body?.shipped ??
        items.map((it) => ({ sku_id: it.sku_id, qty: it.qty_planned }))
      ).map((s) => [s.sku_id, s.qty]),
    );
    if (![...shippedQty.values()].some((qty) => qty > 0))
      throw badRequest('实际发货数量必须大于 0');
    db.tx(() => {
      const outbound = items.filter(
        (it) => (shippedQty.get(it.sku_id) ?? 0) > 0,
      );
      const costs = postMovements(
        db,
        outbound.map((it) => ({
          sku_id: it.sku_id,
          warehouse_id: row.warehouse_id as number,
          qty: -(shippedQty.get(it.sku_id) ?? 0),
          type: 'shipment_out',
          reservation_qty: it.qty_planned,
          ref_type: 'fba_shipments',
          ref_id: id,
          occurred_at: at,
          created_by: user.id,
          remark: `FBA 发货 ${row.shipment_no}`,
        })),
      );
      const costBySku = new Map(
        outbound.map((it, i) => [
          it.sku_id,
          costs[i]!.cost / shippedQty.get(it.sku_id)!,
        ]),
      );
      for (const it of items) {
        reserve(db, it.sku_id, row.warehouse_id as number, it.qty_planned, -1);
        db.run(
          'UPDATE fba_shipment_items SET qty_shipped = ?, label_count = ?, unit_cost = ? WHERE shipment_id = ? AND sku_id = ?',
          shippedQty.get(it.sku_id) ?? 0,
          shippedQty.get(it.sku_id) ?? 0,
          costBySku.get(it.sku_id) ?? it.unit_cost,
          id,
          it.sku_id,
        );
      }
    });
    const tracking =
      body?.tracking_no ??
      `FBA${String(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM fba_shipments')!.n).padStart(8, '0')}US`;
    if (db.has('tracking_events'))
      generateTracking(
        db,
        tracking,
        'Shenzhen, CN',
        `${row.destination_fc ?? 'Amazon FC'}, ${row.marketplace}`,
        'in_transit',
      );
    db.update('fba_shipments', id, {
      status: 'in_transit',
      shipped_at: at,
      tracking_no: tracking,
      ...(body?.freight_cost !== undefined
        ? { freight_cost: body.freight_cost }
        : {}),
    });
    if (db.has('first_leg_orders'))
      db.run(
        "UPDATE first_leg_orders SET tracking_no = ?, status = 'in_transit' WHERE shipment_id = ? AND status IN ('quoted','booked','picked_up')",
        tracking,
        id,
      );
    log(db, 'fba_shipments', id, 'ship', `已发货，跟踪号 ${tracking}`, user.id);
    return ok(c, shipOut(db, db.get(`${SHIP_SELECT} WHERE f.id = ?`, id)!));
  },
);

/** 状态流转：到仓 / 签收（录入 Amazon 签收数量与破损）/ 关闭 / 取消（释放占用） */
routes.post(
  '/shipments/:id/status',
  requirePerm('supply:shipment:write'),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = idParam(c);
    const row = db.get<Record<string, unknown>>(
      `${SHIP_SELECT} WHERE f.id = ?`,
      id,
    );
    if (!row) throw notFound('发货单不存在');
    const body = await parseBody(
      c,
      z
        .object({
          status: z.string(),
          received: z
            .array(
              z.object({
                sku_id: z.number(),
                qty: z.number().min(0),
                damaged: z.number().min(0).default(0),
              }),
            )
            .optional(),
        })
        .optional(),
    );
    const next = body?.status;
    if (
      next &&
      ['pending_approval', 'packing', 'label_created', 'in_transit'].includes(
        next,
      )
    )
      throw badRequest('请使用提交审批、装箱或发货操作');
    if (!next || !SHIP_FLOW[String(row.status)]?.includes(next))
      throw badRequest(`发货单不能从 ${row.status} 变为 ${next}`);
    const at = new Date().toISOString();
    if (next === 'cancelled') {
      if (row.status === 'pending_approval' && row.approval_id)
        db.run(
          "UPDATE approval_instances SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'pending'",
          at,
          row.approval_id,
        );
      if (row.status === 'label_created')
        for (const it of shipItems(db, id))
          reserve(
            db,
            it.sku_id,
            row.warehouse_id as number,
            it.qty_planned,
            -1,
          );
    }
    if (next === 'delivered' || next === 'checked_in') {
      if (next === 'delivered' && body?.received) {
        const items = shipItems(db, id);
        if (
          new Set(body.received.map((r) => r.sku_id)).size !==
            body.received.length ||
          body.received.some((r) => {
            const it = items.find((i) => i.sku_id === r.sku_id);
            return !it || r.qty + r.damaged > it.qty_shipped;
          })
        )
          throw badRequest('签收明细包含重复、无关或超过发货数量的 SKU');
        for (const r of body.received)
          db.run(
            'UPDATE fba_shipment_items SET qty_received = ?, qty_damaged = ? WHERE shipment_id = ? AND sku_id = ?',
            r.qty,
            r.damaged,
            id,
            r.sku_id,
          );
      } else if (next === 'delivered') {
        db.run(
          'UPDATE fba_shipment_items SET qty_received = qty_shipped WHERE shipment_id = ?',
          id,
        );
      }
      if (db.has('tracking_events') && row.tracking_no)
        db.insert('tracking_events', {
          tracking_no: row.tracking_no as string,
          occurred_at: at,
          location: String(row.destination_fc ?? 'Amazon FC'),
          status: next === 'delivered' ? 'delivered' : 'arrived',
          description:
            next === 'delivered' ? 'Amazon 仓库已签收' : '已到达 Amazon 仓库',
          source: 'demo',
        });
      if (db.has('first_leg_orders'))
        db.run(
          "UPDATE first_leg_orders SET status = 'delivered', delivered_at = ? WHERE shipment_id = ? AND status IN ('in_transit','checked_in')",
          at,
          id,
        );
      // FBA stock lives in listing_daily_stats (synced from Amazon) – record the expected inbound on today's row
      if (next === 'delivered') {
        for (const it of shipItems(db, id)) {
          const listing = db.get<{ id: number }>(
            'SELECT id FROM listings WHERE sku_id = ? AND store_id = ? LIMIT 1',
            it.sku_id,
            row.store_id,
          );
          if (listing) {
            const today = new Date().toISOString().slice(0, 10);
            db.run(
              'INSERT INTO listing_daily_stats (listing_id, date, fba_available, fba_inbound) VALUES (?, ?, 0, 0) ON CONFLICT(listing_id, date) DO UPDATE SET fba_inbound = MAX(0, fba_inbound - ?)',
              listing.id,
              today,
              it.qty_shipped,
            );
          }
        }
      }
    }
    db.update('fba_shipments', id, {
      status: next,
      ...(next === 'delivered' ? { delivered_at: at } : {}),
      ...(next === 'closed' ? { closed_at: at } : {}),
    });
    log(
      db,
      'fba_shipments',
      id,
      next,
      `状态更新为 ${SHIP_STATUS[next] ?? next}`,
      user.id,
    );
    return ok(c, shipOut(db, db.get(`${SHIP_SELECT} WHERE f.id = ?`, id)!));
  },
);

/** 头程费用分摊到 SKU（按件 / 重量 / 体积） */
routes.post(
  '/shipments/:id/allocate',
  requirePerm('supply:shipment:write'),
  async (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const row = db.findById<{ freight_cost: number }>('fba_shipments', id);
    if (!row) throw notFound('发货单不存在');
    if (!row.freight_cost) throw badRequest('请先录入头程费用');
    const body = await parseBody(
      c,
      z
        .object({
          basis: z.enum(['qty', 'weight', 'volume']).default('weight'),
          update_sku_cost: z.boolean().default(true),
        })
        .optional(),
    );
    const basis = body?.basis ?? 'weight';
    const items = db.all<{
      sku_id: number;
      qty_shipped: number;
      weight_g: number;
      length_cm: number;
      width_cm: number;
      height_cm: number;
    }>(
      'SELECT i.sku_id, i.qty_shipped, k.weight_g, k.length_cm, k.width_cm, k.height_cm FROM fba_shipment_items i JOIN skus k ON k.id = i.sku_id WHERE i.shipment_id = ? AND i.qty_shipped > 0',
      id,
    );
    const metric = (it: (typeof items)[number]) =>
      basis === 'qty'
        ? it.qty_shipped
        : basis === 'volume'
          ? (it.qty_shipped * it.length_cm * it.width_cm * it.height_cm) / 6000
          : (it.qty_shipped * it.weight_g) / 1000;
    const totalMetric = items.reduce((a, it) => a + metric(it), 0);
    db.tx(() => {
      for (const it of items) {
        const perUnit = round2(
          (row.freight_cost *
            (totalMetric ? metric(it) / totalMetric : 1 / items.length)) /
            it.qty_shipped,
        );
        db.run(
          'UPDATE fba_shipment_items SET allocated_cost = ? WHERE shipment_id = ? AND sku_id = ?',
          perUnit,
          id,
          it.sku_id,
        );
        if (body?.update_sku_cost)
          db.run(
            'UPDATE skus SET first_leg_cost = ? WHERE id = ?',
            perUnit,
            it.sku_id,
          );
      }
    });
    return ok(c, {
      basis,
      freight_cost: row.freight_cost,
      lines: items.map((it) => ({
        sku_id: it.sku_id,
        per_unit: round2(
          (row.freight_cost *
            (totalMetric ? metric(it) / totalMetric : 1 / items.length)) /
            it.qty_shipped,
        ),
      })),
    });
  },
);

/** 报关清关资料：customs(报关单) / packing(装箱单) / invoice(商业发票) / fnsku(多站点 FNSKU 标签) */
routes.get(
  '/shipments/:id/export',
  requirePerm('supply:shipment:read'),
  (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const row = db.get<Record<string, unknown>>(
      `${SHIP_SELECT} WHERE f.id = ?`,
      id,
    );
    if (!row) throw notFound('发货单不存在');
    const type = c.req.query('type') ?? 'packing';
    const items = shipItems(db, id);
    const company = db.get<{ value: unknown }>(
      "SELECT value FROM settings WHERE key = 'company'",
    )?.value;
    const companyName =
      (typeof company === 'string' ? JSON.parse(company) : company)?.name ?? '';
    const hs = new Map(
      db
        .all<{
          id: number;
          hs_code: string | null;
          name_en: string | null;
          declared_value: number | null;
          origin_country: string;
        }>(
          'SELECT p.id, p.hs_code, p.name_en, p.declared_value, p.origin_country FROM products p JOIN skus k ON k.product_id = p.id',
        )
        .map((p) => [p.id, p]),
    );
    const productOf = new Map(
      db
        .all<{
          id: number;
          product_id: number;
          spu: string;
        }>('SELECT id, product_id, spu FROM skus')
        .map((k) => [k.id, k]),
    );
    const detail = items.map((it) => ({
      ...it,
      ...(productOf.get(it.sku_id)
        ? (hs.get(productOf.get(it.sku_id)!.product_id) ?? {})
        : {}),
      spu: productOf.get(it.sku_id)?.spu ?? '',
    }));
    const head = {
      shipment_no: row.shipment_no,
      store: row.store_name,
      date:
        (row.shipped_at as string | null)?.slice(0, 10) ??
        new Date().toISOString().slice(0, 10),
      from: row.warehouse_name,
      to: row.destination_fc ?? '',
      boxes: row.boxes,
      weight_kg: row.total_weight_kg,
      vat_no: row.vat_no ?? '',
      incoterm: 'DDP',
      company: companyName,
    };
    if (type === 'packing') {
      const lines: Record<string, unknown>[] = detail.map((d) => ({
        box_no: d.box_no,
        sku: d.sku,
        fnsku: d.fnsku,
        sku_name: d.sku_name,
        qty_shipped: d.qty_shipped,
        uom: 'PCS',
        weight: round2(((d.weight_g ?? 0) * d.qty_shipped) / 1000),
      }));
      lines.push({
        box_no: '合计',
        sku: '',
        fnsku: '',
        sku_name: '',
        qty_shipped: items.reduce((a, i) => a + i.qty_shipped, 0),
        uom: '',
        weight: row.total_weight_kg,
      });
      return exportData(c, {
        filename: `packing-list-${row.shipment_no}`,
        labels: ['箱号', 'SKU', 'FNSKU', '品名', '数量', '单位', '毛重(kg)'],
        columns: [
          'box_no',
          'sku',
          'fnsku',
          'sku_name',
          'qty_shipped',
          'uom',
          'weight',
        ],
        rows: lines,
      });
    }
    if (type === 'invoice')
      return exportData(c, {
        filename: `commercial-invoice-${row.shipment_no}`,
        labels: [
          'SKU',
          'FNSKU',
          '品名(英文)',
          '数量',
          '单价(USD)',
          '总价(USD)',
          '原产国',
          '海关编码',
        ],
        columns: [
          'sku',
          'fnsku',
          'name_en',
          'qty_shipped',
          'unit_price',
          'amount',
          'origin_country',
          'hs_code',
        ],
        rows: detail.map((d) => ({
          sku: d.sku,
          fnsku: d.fnsku,
          name_en: d.name_en ?? d.sku_name,
          qty_shipped: d.qty_shipped,
          unit_price: round2((d.declared_value ?? d.unit_cost) / 7.1),
          amount: round2(
            ((d.declared_value ?? d.unit_cost) / 7.1) * d.qty_shipped,
          ),
          origin_country: d.origin_country ?? 'CN',
          hs_code: d.hs_code ?? '',
        })),
      });
    if (type === 'fnsku')
      return exportData(c, {
        filename: `fnsku-labels-${row.shipment_no}`,
        labels: ['FNSKU', 'SKU', '品名', '数量', '箱号', '条件', '店铺站点'],
        columns: [
          'fnsku',
          'sku',
          'sku_name',
          'qty_shipped',
          'box_no',
          'condition',
          'marketplace',
        ],
        rows: detail.map((d) => ({
          fnsku: d.fnsku,
          sku: d.sku,
          sku_name: d.sku_name,
          qty_shipped: d.qty_shipped,
          box_no: d.box_no,
          condition: 'New',
          marketplace: row.marketplace,
        })),
      });
    // customs declaration
    return exportData(c, {
      filename: `customs-declaration-${row.shipment_no}`,
      labels: [
        '发货单号',
        '出口公司',
        '发货仓',
        '目的仓',
        '箱数',
        '毛重(kg)',
        'VAT 税号',
        'SKU',
        '海关编码',
        '品名(英文)',
        '数量',
        '申报单价(USD)',
        '申报总价(USD)',
        '原产国',
      ],
      columns: [
        'shipment_no',
        'company',
        'from',
        'to',
        'boxes',
        'weight_kg',
        'vat_no',
        'sku',
        'hs_code',
        'name_en',
        'qty_shipped',
        'declared_unit',
        'declared_total',
        'origin_country',
      ],
      rows: detail.map((d) => ({
        ...head,
        sku: d.sku,
        hs_code: d.hs_code ?? '',
        name_en: d.name_en ?? d.sku_name,
        qty_shipped: d.qty_shipped,
        declared_unit: round2((d.declared_value ?? d.unit_cost) / 7.1),
        declared_total: round2(
          ((d.declared_value ?? d.unit_cost) / 7.1) * d.qty_shipped,
        ),
        origin_country: d.origin_country ?? 'CN',
      })),
    });
  },
);

/** 打印装箱单 / 箱唛（返回可打印 HTML） */
routes.get('/shipments/:id/print', requirePerm('supply:shipment:read'), (c) => {
  const db = c.get('db');
  const row = db.get<Record<string, unknown>>(
    `${SHIP_SELECT} WHERE f.id = ?`,
    idParam(c),
  );
  if (!row) throw notFound('发货单不存在');
  const items = shipItems(db, row.id as number);
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>装箱单 ${row.shipment_no}</title><style>body{font-family:-apple-system,"PingFang SC",sans-serif;padding:32px;color:#0f172a}h1{font-size:20px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:12px}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left}th{background:#f1f5f9}.meta{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:12px;font-size:12px}.meta b{display:block;color:#64748b;font-weight:500;font-size:11px}@media print{button{display:none}}</style></head><body>
<h1>PACKING LIST / 装箱单</h1><div>${row.shipment_no} · ${row.store_name}</div>
<div class="meta"><div><b>From 发货仓</b>${row.warehouse_name}</div><div><b>To 目的仓</b>${row.destination_fc ?? '-'}</div><div><b>Boxes 箱数</b>${row.boxes}</div><div><b>Weight 毛重</b>${row.total_weight_kg} kg</div><div><b>Date 日期</b>${String(row.shipped_at ?? row.created_at).slice(0, 10)}</div><div><b>Tracking 跟踪号</b>${row.tracking_no ?? '-'}</div><div><b>VAT 税号</b>${row.vat_no ?? '-'}</div><div><b>Shipment ID</b>${row.shipment_id ?? '-'}</div></div>
<table><thead><tr><th>箱号</th><th>SKU</th><th>FNSKU</th><th>品名</th><th>发货数量</th><th>重量(kg)</th></tr></thead><tbody>${items.map((it) => `<tr><td>${it.box_no}</td><td>${it.sku}</td><td>${it.fnsku ?? '-'}</td><td>${it.sku_name}</td><td>${it.qty_shipped || it.qty_planned}</td><td>${round2(((it.weight_g ?? 0) * (it.qty_shipped || it.qty_planned)) / 1000)}</td></tr>`).join('')}</tbody></table>
<button onclick="window.print()" style="margin-top:24px;padding:8px 16px">打印</button></body></html>`;
  return c.newResponse(html, 200, {
    'Content-Type': 'text/html; charset=utf-8',
  });
});

// ── overseas stocking ────────────────────────────────────────────────────

const OS_SELECT = `SELECT o.*, w.name AS warehouse_name, w.country, sw.name AS source_warehouse_name, u.name AS creator_name FROM overseas_stocking_orders o JOIN warehouses w ON w.id = o.warehouse_id JOIN warehouses sw ON sw.id = o.source_warehouse_id LEFT JOIN users u ON u.id = o.created_by`;

interface OsItem {
  order_id: number;
  sku_id: number;
  qty_planned: number;
  qty_shipped: number;
  qty_received: number;
  unit_cost: number;
  allocated_cost: number;
  sku?: string;
  sku_name?: string;
  weight_g?: number;
  available?: number;
}

const osItems = (db: Db, id: number): OsItem[] =>
  db.all<OsItem>(
    'SELECT i.*, k.sku, k.name AS sku_name, k.weight_g FROM overseas_stocking_items i JOIN skus k ON k.id = i.sku_id WHERE i.order_id = ? ORDER BY i.id',
    id,
  );
const osOut = (db: Db, row: Record<string, unknown>) => ({
  ...row,
  items: osItems(db, row.id as number),
});

routes.get(
  '/overseas-orders',
  requirePerm('supply:overseas_stocking:read'),
  (c) => {
    const db = c.get('db');
    const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
    const q = parseQuery(
      c,
      z.object({
        keyword: z.string().optional(),
        status: z.string().optional(),
        warehouse_id: z.coerce.number().optional(),
        source_warehouse_id: z.coerce.number().optional(),
      }),
    );
    const parts: string[] = [];
    const params: unknown[] = [];
    if (q.keyword)
      (parts.push(
        '(o.order_no LIKE ? OR o.tracking_no LIKE ? OR EXISTS (SELECT 1 FROM overseas_stocking_items i JOIN skus k ON k.id = i.sku_id WHERE i.order_id = o.id AND (k.sku LIKE ? OR k.name LIKE ?)))',
      ),
        params.push(
          `%${q.keyword}%`,
          `%${q.keyword}%`,
          `%${q.keyword}%`,
          `%${q.keyword}%`,
        ));
    if (q.status) (parts.push('o.status = ?'), params.push(q.status));
    if (q.warehouse_id)
      (parts.push('o.warehouse_id = ?'), params.push(q.warehouse_id));
    if (q.source_warehouse_id)
      (parts.push('o.source_warehouse_id = ?'),
        params.push(q.source_warehouse_id));
    const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
    const total = db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM overseas_stocking_orders o JOIN warehouses w ON w.id = o.warehouse_id${where}`,
      ...params,
    )!.n;
    const items = db
      .all(
        `${OS_SELECT}${where} ORDER BY ${safeSort(db, 'overseas_stocking_orders', 'o', sort)} LIMIT ? OFFSET ?`,
        ...params,
        pageSize,
        (page - 1) * pageSize,
      )
      .map((o) => ({
        ...o,
        items: osItems(db, o.id),
        skus_summary: osItems(db, o.id)
          .slice(0, 4)
          .map((it) => it.sku)
          .join(', '),
      }));
    const counts = db.all<{ status: string; n: number }>(
      'SELECT status, COUNT(*) AS n FROM overseas_stocking_orders GROUP BY status',
    );
    return paged(
      c,
      { items, total, page, pageSize },
      {
        summary: {
          by_status: Object.fromEntries(counts.map((r) => [r.status, r.n])),
        },
      },
    );
  },
);
/** 海外仓库存概览（目标仓可售 / 在途 / 近 30 天周转） */
routes.get(
  '/overseas-orders/overview',
  requirePerm('supply:overseas_stocking:read'),
  (c) => {
    const db = c.get('db');
    const rows = db.all<{
      id: number;
      name: string;
      country: string | null;
      available: number;
      in_transit: number;
      skus: number;
      value: number;
    }>(
      `SELECT w.id, w.name, w.country, COALESCE(SUM(s.available), 0) AS available, COALESCE(SUM(s.in_transit), 0) AS in_transit, SUM(CASE WHEN s.available > 0 THEN 1 ELSE 0 END) AS skus, 0 AS value
     FROM warehouses w LEFT JOIN stock s ON s.warehouse_id = w.id WHERE w.type = 'overseas' GROUP BY w.id ORDER BY w.id`,
    );
    return ok(c, {
      warehouses: rows,
      in_transit_orders: db.count('overseas_stocking_orders', {
        status: 'in_transit',
      }),
      packing_orders: db.count('overseas_stocking_orders', {
        status: 'packing',
      }),
      pending_approval: db.count('overseas_stocking_orders', {
        status: 'pending_approval',
      }),
    });
  },
);

routes.get(
  '/overseas-orders/:id',
  requirePerm('supply:overseas_stocking:read'),
  (c) => {
    const db = c.get('db');
    const row = db.get<Record<string, unknown>>(
      `${OS_SELECT} WHERE o.id = ?`,
      idParam(c),
    );
    if (!row) throw notFound('备货单不存在');
    const movements = db.all(
      "SELECT m.*, k.sku, u.name AS operator_name FROM stock_movements m JOIN skus k ON k.id = m.sku_id LEFT JOIN users u ON u.id = m.created_by WHERE m.ref_type = 'overseas_stocking' AND m.ref_id = ? ORDER BY m.id",
      String(row.id),
    );
    const events = db.all(
      "SELECT e.*, u.name AS user_name FROM shipping_events e LEFT JOIN users u ON u.id = e.created_by WHERE e.ref_type = 'overseas_stocking' AND e.ref_id = ? ORDER BY e.id",
      row.id,
    );
    return ok(c, {
      ...osOut(db, row),
      movements,
      events,
      approval: latestForDoc(db, 'overseas_stocking_orders', row.id as number),
    });
  },
);

const osBody = z.object({
  warehouse_id: z.number(),
  source_warehouse_id: z.number(),
  carrier_id: z.number().nullable().optional(),
  channel_id: z.number().nullable().optional(),
  channel_kind: z.enum(['express', 'air', 'sea', 'truck']).default('sea'),
  boxes: z.number().int().min(1).default(1),
  freight_cost: z.number().default(0),
  remarks: z.string().optional(),
  items: z
    .array(z.object({ sku_id: z.number(), qty_planned: z.number().positive() }))
    .min(1)
    .refine(
      (items) => new Set(items.map((i) => i.sku_id)).size === items.length,
      '同一 SKU 只能添加一次',
    ),
});

routes.post(
  '/overseas-orders',
  requirePerm('supply:overseas_stocking:write'),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const body = await parseBody(c, osBody);
    if (body.warehouse_id === body.source_warehouse_id)
      throw badRequest('目标仓与发货仓不能相同');
    if (
      !db.findById('warehouses', body.warehouse_id) ||
      !db.findById('warehouses', body.source_warehouse_id)
    )
      throw badRequest('目标仓或发货仓不存在');
    const rows = body.items.map((it) => {
      const sku = db.findById<{ unit_cost: number; weight_g: number }>(
        'skus',
        it.sku_id,
      );
      if (!sku) throw badRequest(`SKU#${it.sku_id} 不存在`);
      return {
        sku_id: it.sku_id,
        qty_planned: it.qty_planned,
        unit_cost: sku.unit_cost,
        _w: sku.weight_g,
      };
    });
    const weight = rows.reduce((a, r) => a + r.qty_planned * r._w, 0) / 1000;
    const row = db.insert<{ id: number }>('overseas_stocking_orders', {
      order_no: nextNo(db, 'overseas_stocking', 'HW'),
      warehouse_id: body.warehouse_id,
      source_warehouse_id: body.source_warehouse_id,
      carrier_id: body.carrier_id ?? null,
      channel_id: body.channel_id ?? null,
      channel_kind: body.channel_kind,
      boxes: body.boxes,
      actual_weight_kg: round2(weight),
      chargeable_weight_kg: round2(weight),
      freight_cost: body.freight_cost,
      status: 'draft',
      created_by: user.id,
      remarks: body.remarks ?? null,
    });
    db.insertMany(
      'overseas_stocking_items',
      rows.map(({ _w, ...r }) => ({ ...r, order_id: row.id })),
    );
    log(
      db,
      'overseas_stocking',
      row.id,
      'create',
      `创建海外仓备货单，${rows.length} 个 SKU`,
      user.id,
    );
    return ok(c, db.get(`${OS_SELECT} WHERE o.id = ?`, row.id), 201);
  },
);

routes.delete(
  '/overseas-orders/:id',
  requirePerm('supply:overseas_stocking:write'),
  (c) => {
    const db = c.get('db');
    const row = db.findById<{ id: number; status: string }>(
      'overseas_stocking_orders',
      idParam(c),
    );
    if (!row) throw notFound('备货单不存在');
    if (!['draft', 'cancelled', 'rejected'].includes(row.status))
      throw badRequest('只有草稿 / 已取消的备货单可以删除');
    db.run('DELETE FROM overseas_stocking_items WHERE order_id = ?', row.id);
    db.delete('overseas_stocking_orders', row.id);
    return ok(c, null);
  },
);

routes.post(
  '/overseas-orders/:id/submit',
  requirePerm('supply:overseas_stocking:write'),
  (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const row = db.get<{
      id: number;
      order_no: string;
      status: string;
      warehouse_name: string;
    }>(`${OS_SELECT} WHERE o.id = ?`, idParam(c));
    if (!row) throw notFound('备货单不存在');
    if (!['draft', 'rejected'].includes(row.status))
      throw badRequest('只有草稿 / 已驳回的备货单可以提交');
    const instanceId = submitApproval(db, user, {
      docType: 'overseas_stocking',
      docTable: 'overseas_stocking_orders',
      docId: row.id,
      docNo: row.order_no,
      title: `海外仓备货单 ${row.order_no} → ${row.warehouse_name}`,
      summary: {
        warehouse: row.warehouse_name,
        skus: osItems(db, row.id).length,
      },
    });
    db.update('overseas_stocking_orders', row.id, {
      status: instanceId ? 'pending_approval' : 'approved',
      approval_id: instanceId ?? null,
    });
    log(
      db,
      'overseas_stocking',
      row.id,
      'submit',
      instanceId ? `提交审批 #${instanceId}` : '无审批流，直接通过',
      user.id,
    );
    return ok(c, { status: instanceId ? 'pending_approval' : 'approved' });
  },
);
onApprovalFinal('overseas_stocking', ({ db, instance, approved }) => {
  if (!instance.doc_id) return;
  db.update('overseas_stocking_orders', instance.doc_id, {
    status: approved ? 'approved' : 'rejected',
  });
  log(
    db,
    'overseas_stocking',
    instance.doc_id,
    'approve',
    approved ? `审批通过 #${instance.id}` : `审批驳回 #${instance.id}`,
    instance.initiator_id ?? null,
  );
});

routes.post(
  '/overseas-orders/:id/pack',
  requirePerm('supply:overseas_stocking:write'),
  (c) => {
    const db = c.get('db');
    const id = idParam(c);
    const row = db.get<{ status: string; source_warehouse_id: number }>(
      `${OS_SELECT} WHERE o.id = ?`,
      id,
    );
    if (!row) throw notFound('备货单不存在');
    if (row.status !== 'approved')
      throw badRequest('只有已审批的备货单可以装箱');
    for (const it of osItems(db, id)) {
      const s = db.get<{ available: number; reserved: number }>(
        'SELECT available, reserved FROM stock WHERE sku_id = ? AND warehouse_id = ?',
        it.sku_id,
        row.source_warehouse_id,
      ) ?? { available: 0, reserved: 0 };
      if (s.available - s.reserved < it.qty_planned)
        throw badRequest(
          `库存不足：${it.sku} 可用 ${s.available - s.reserved}，需要 ${it.qty_planned}`,
        );
    }
    db.tx(() => {
      for (const it of osItems(db, id))
        reserve(db, it.sku_id, row.source_warehouse_id, it.qty_planned, 1);
    });
    db.update('overseas_stocking_orders', id, { status: 'packing' });
    log(
      db,
      'overseas_stocking',
      id,
      'pack',
      '装箱完成，库存已占用',
      c.get('user').id,
    );
    return ok(c, { status: 'packing' });
  },
);

/** 发货：发货仓 overseas_out 出库；目标仓记录在途 */
routes.post(
  '/overseas-orders/:id/ship',
  requirePerm('supply:overseas_stocking:write'),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = idParam(c);
    const row = db.get<Record<string, unknown>>(
      `${OS_SELECT} WHERE o.id = ?`,
      id,
    );
    if (!row) throw notFound('备货单不存在');
    if (row.status !== 'packing')
      throw badRequest('只有装箱中的备货单可以发货');
    const body = await parseBody(
      c,
      z
        .object({
          tracking_no: z.string().optional(),
          chargeable_weight_kg: z.number().optional(),
          freight_cost: z.number().optional(),
        })
        .optional(),
    );
    const at = new Date().toISOString();
    const items = osItems(db, id);
    return db.tx(() => {
      const costs = postMovements(
        db,
        items.map((it) => ({
          sku_id: it.sku_id,
          warehouse_id: row.source_warehouse_id as number,
          qty: -it.qty_planned,
          type: 'overseas_out',
          reservation_qty: it.qty_planned,
          ref_type: 'overseas_stocking',
          ref_id: id,
          occurred_at: at,
          created_by: user.id,
          remark: `海外仓备货 ${row.order_no}`,
        })),
      );
      for (const [index, it] of items.entries()) {
        reserve(
          db,
          it.sku_id,
          row.source_warehouse_id as number,
          it.qty_planned,
          -1,
        );
        db.run(
          'UPDATE overseas_stocking_items SET qty_shipped = ?, unit_cost = ? WHERE order_id = ? AND sku_id = ?',
          it.qty_planned,
          costs[index]!.cost / it.qty_planned,
          id,
          it.sku_id,
        );
        db.run(
          'INSERT INTO stock (sku_id, warehouse_id, in_transit) VALUES (?, ?, ?) ON CONFLICT(sku_id, warehouse_id) DO UPDATE SET in_transit = in_transit + excluded.in_transit',
          it.sku_id,
          row.warehouse_id,
          it.qty_planned,
        );
      }
      const tracking =
        body?.tracking_no ??
        `HW${String(id).padStart(6, '0')}${String(row.warehouse_id)}`;
      if (db.has('tracking_events'))
        generateTracking(
          db,
          tracking,
          'Shenzhen, CN',
          String(row.warehouse_name),
          'in_transit',
        );
      db.update('overseas_stocking_orders', id, {
        status: 'in_transit',
        shipped_at: at,
        tracking_no: tracking,
        ...(body?.chargeable_weight_kg !== undefined
          ? { chargeable_weight_kg: body.chargeable_weight_kg }
          : {}),
        ...(body?.freight_cost !== undefined
          ? { freight_cost: body.freight_cost }
          : {}),
      });
      log(
        db,
        'overseas_stocking',
        id,
        'ship',
        `已发货，跟踪号 ${tracking}`,
        user.id,
      );
      return ok(c, osOut(db, db.get(`${OS_SELECT} WHERE o.id = ?`, id)!));
    });
  },
);

/** 签收：目标仓 overseas_in 入库（按头程费用分摊后的单位成本） */
routes.post(
  '/overseas-orders/:id/receive',
  requirePerm('supply:overseas_stocking:write'),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = idParam(c);
    const row = db.get<Record<string, unknown>>(
      `${OS_SELECT} WHERE o.id = ?`,
      id,
    );
    if (!row) throw notFound('备货单不存在');
    if (row.status !== 'in_transit')
      throw badRequest('只有运输中的备货单可以签收');
    const body = await parseBody(
      c,
      z
        .object({
          received: z
            .array(z.object({ sku_id: z.number(), qty: z.number().min(0) }))
            .optional(),
          allocation_basis: z
            .enum(['chargeable_weight', 'actual_weight', 'volume'])
            .optional(),
        })
        .optional(),
    );
    const basis =
      body?.allocation_basis ??
      (String(row.allocation_basis) as
        | 'chargeable_weight'
        | 'actual_weight'
        | 'volume');
    const items = osItems(db, id);
    if (
      body?.received &&
      (new Set(body.received.map((r) => r.sku_id)).size !==
        body.received.length ||
        body.received.some((r) => {
          const it = items.find((i) => i.sku_id === r.sku_id);
          return !it || r.qty > it.qty_shipped - it.qty_received;
        }))
    )
      throw badRequest('签收明细含重复、无关或超过发货数量的 SKU');
    const received = new Map(
      (
        body?.received ??
        items.map((it) => ({
          sku_id: it.sku_id,
          qty: it.qty_shipped - it.qty_received,
        }))
      ).map((r) => [r.sku_id, r.qty]),
    );
    const volumeKg = (it: OsItem) =>
      db.get<{ v: number }>(
        'SELECT length_cm * width_cm * height_cm / 6000 AS v FROM skus WHERE id = ?',
        it.sku_id,
      )?.v ?? 0;
    const actualKg = (it: OsItem) =>
      (it.qty_shipped * (it.weight_g ?? 0)) / 1000;
    const metric = (it: OsItem) =>
      basis === 'actual_weight'
        ? actualKg(it)
        : basis === 'volume'
          ? it.qty_shipped * volumeKg(it)
          : Math.max(actualKg(it), it.qty_shipped * volumeKg(it));
    const totalMetric = items.reduce((a, it) => a + metric(it), 0);
    const freight = Number(row.freight_cost);
    const at = new Date().toISOString();
    const incoming = items.filter((it) => (received.get(it.sku_id) ?? 0) > 0);
    if (!incoming.length) throw badRequest('本次签收数量必须大于 0');
    if (
      items.some((it) => it.qty_received > 0) &&
      basis !== row.allocation_basis
    )
      throw badRequest('部分签收后不能修改头程分摊方式');
    return db.tx(() => {
      postMovements(
        db,
        incoming.map((it) => {
          const share =
            freight && totalMetric ? (metric(it) / totalMetric) * freight : 0;
          const perUnit = round2(
            it.unit_cost + share / Math.max(1, it.qty_shipped),
          );
          db.run(
            'UPDATE overseas_stocking_items SET qty_received = ?, allocated_cost = ? WHERE order_id = ? AND sku_id = ?',
            it.qty_received + (received.get(it.sku_id) ?? 0),
            round2(share / Math.max(1, it.qty_shipped)),
            id,
            it.sku_id,
          );
          return {
            sku_id: it.sku_id,
            warehouse_id: row.warehouse_id as number,
            qty: received.get(it.sku_id) ?? 0,
            type: 'overseas_in',
            ref_type: 'overseas_stocking',
            ref_id: id,
            unit_cost: perUnit,
            lot_no: `${row.order_no}`,
            occurred_at: at,
            created_by: user.id,
            remark: `海外仓入库 ${row.order_no}（头程按 ${basis} 分摊）`,
          };
        }),
      );
      for (const it of incoming)
        db.run(
          'UPDATE stock SET in_transit = MAX(0, in_transit - ?) WHERE sku_id = ? AND warehouse_id = ?',
          received.get(it.sku_id)!,
          it.sku_id,
          row.warehouse_id,
        );
      const complete = items.every(
        (it) =>
          it.qty_received + (received.get(it.sku_id) ?? 0) >= it.qty_shipped,
      );
      db.update('overseas_stocking_orders', id, {
        status: complete ? 'received' : 'in_transit',
        received_at: complete ? at : null,
        allocation_basis: basis,
      });
      if (complete && db.has('tracking_events') && row.tracking_no)
        db.insert('tracking_events', {
          tracking_no: row.tracking_no as string,
          occurred_at: at,
          location: String(row.warehouse_name),
          status: 'delivered',
          description: '海外仓已签收入库',
          source: 'demo',
        });
      log(
        db,
        'overseas_stocking',
        id,
        'receive',
        `海外仓签收，${items.length} 个 SKU 入库`,
        user.id,
      );
      return ok(c, osOut(db, db.get(`${OS_SELECT} WHERE o.id = ?`, id)!));
    });
  },
);

routes.post(
  '/overseas-orders/:id/cancel',
  requirePerm('supply:overseas_stocking:write'),
  (c) => {
    const db = c.get('db');
    const row = db.get<{
      id: number;
      status: string;
      approval_id: number | null;
      source_warehouse_id: number;
    }>(`${OS_SELECT} WHERE o.id = ?`, idParam(c));
    if (!row) throw notFound('备货单不存在');
    if (
      ![
        'draft',
        'pending_approval',
        'approved',
        'rejected',
        'packing',
      ].includes(row.status)
    )
      throw badRequest(`状态为 ${row.status} 的备货单不能取消`);
    if (row.status === 'pending_approval' && row.approval_id)
      db.run(
        "UPDATE approval_instances SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'pending'",
        new Date().toISOString(),
        row.approval_id,
      );
    if (row.status === 'packing')
      for (const it of osItems(db, row.id))
        reserve(db, it.sku_id, row.source_warehouse_id, it.qty_planned, -1);
    db.update('overseas_stocking_orders', row.id, { status: 'cancelled' });
    log(
      db,
      'overseas_stocking',
      row.id,
      'cancel',
      '取消备货单',
      c.get('user').id,
    );
    return ok(c, { status: 'cancelled' });
  },
);

export default routes;
export const label = '发货';
export const description = 'FBA 发货单、海外仓备货单与报关资料';
