import type { SeedContext, SeedDef } from '../../db/seed.ts';
import { postMovement, postMovements } from './stock.ts';

/**
 * 仓库 / 库位 / 期初库存（带成本批次）.
 * Demand per SKU comes from the sales seed (`ctx.shared.salesBySkuDay`) so local stock
 * covers a realistic number of selling days.
 */
const seed: SeedDef = {
  order: 40,
  description: '库存：仓库 / 库位 / 期初批次',
  ensure(db) {
    for (const w of [
      { code: 'SZ-QH', name: '深圳前海仓', type: 'local', country: 'CN', currency: 'CNY', is_default: true, address: '深圳市南山区前海', contact: '王仓管', phone: '13800000001' },
      { code: 'DG-CL', name: '东莞常平仓', type: 'local', country: 'CN', currency: 'CNY', address: '东莞市常平镇', contact: '李仓管', phone: '13800000002' },
    ]) {
      if (!db.get('SELECT id FROM warehouses WHERE code = ?', w.code)) db.insert('warehouses', { ...w, status: 'active', capacity: 20000 });
    }
  },
  run(ctx) {
    const { db, rng, today } = ctx;
    const skus = ctx.shared.skus as Array<{ id: number; sku: string; unit_cost: number; weight_g: number }>;
    const salesBySkuDay = ctx.shared.salesBySkuDay as Map<number, Array<{ day: string; units: number }>>;
    const span = Math.max(1, ctx.days - 30);
    const dailyDemand = new Map<number, number>();
    for (const [skuId, rows] of salesBySkuDay) {
      const recent = rows.filter((r) => r.day >= addDays(today, -30));
      dailyDemand.set(skuId, recent.reduce((a, r) => a + r.units, 0) / 30);
    }
    void span;

    const warehouses = [
      { code: 'SZ-QH', name: '深圳前海仓', type: 'local', country: 'CN', currency: 'CNY', is_default: true, address: '深圳市南山区前海', contact: '王仓管', phone: '13800000001', capacity: 20000 },
      { code: 'DG-CL', name: '东莞常平仓', type: 'local', country: 'CN', currency: 'CNY', is_default: false, address: '东莞市常平镇', contact: '李仓管', phone: '13800000002', capacity: 12000 },
      { code: 'US-NJ', name: '美国新泽西海外仓', type: 'overseas', provider: '新泽西联合仓', country: 'US', currency: 'USD', is_default: false, address: 'Edison, NJ 08817', contact: 'Kevin', phone: '+1 908 555 0101', capacity: 8000 },
      { code: 'US-LA', name: '美国洛杉矶海外仓', type: 'overseas', provider: 'LA Smart Logistics', country: 'US', currency: 'USD', is_default: false, address: 'City of Industry, CA 91745', contact: 'Mia', phone: '+1 626 555 0102', capacity: 8000 },
      { code: 'DE-FRA', name: '德国法兰克福海外仓', type: 'overseas', provider: 'Frankfurt Hub GmbH', country: 'DE', currency: 'EUR', is_default: false, address: 'Frankfurt am Main 65929', contact: 'Lukas', phone: '+49 69 555 0103', capacity: 5000 },
      { code: 'FBA-VIRTUAL', name: '亚马逊 FBA 仓（汇总）', type: 'fba', provider: 'Amazon', country: 'US', currency: 'USD', is_default: false, address: 'Amazon Fulfillment Network', contact: '-', phone: '-', capacity: 0, status: 'active', notes: 'FBA 库存来自各站点 Listing 日度库存，不在此维护批次' },
      { code: 'AWD-VIRTUAL', name: '亚马逊 AWD 仓', type: 'awd', provider: 'Amazon Warehousing', country: 'US', currency: 'USD', is_default: false, address: 'Amazon AWD Network', contact: '-', phone: '-', capacity: 0, status: 'active' },
    ];
    const whId: Record<string, number> = {};
    for (const w of warehouses) {
      // `ensure` may already have created the two local warehouses – keep their ids stable
      const existing = db.get<{ id: number }>('SELECT id FROM warehouses WHERE code = ?', w.code);
      if (existing) {
        whId[w.code] = existing.id;
        db.update('warehouses', existing.id, { ...w, status: w.status ?? 'active' });
      } else whId[w.code] = db.insert<{ id: number }>('warehouses', { ...w, status: w.status ?? 'active' }).id;
    }
    ctx.shared.warehouses = db.all('SELECT * FROM warehouses ORDER BY id');
    ctx.shared.warehouseIds = whId;

    // bin locations for the two local warehouses
    const locations: Array<Record<string, unknown>> = [];
    for (const code of ['SZ-QH', 'DG-CL']) {
      for (const zone of ['A', 'B', 'C']) for (let aisle = 1; aisle <= 2; aisle++) for (let level = 1; level <= 3; level++) locations.push({ warehouse_id: whId[code], code: `${zone}-${String(aisle).padStart(2, '0')}-${String(level).padStart(2, '0')}`, zone: `${zone} 区`, capacity: 200, status: 'active' });
    }
    db.insertMany('locations', locations);

    // opening stock: local warehouses hold 25–70 selling days, overseas warehouses ~40% of SKUs
    const zhao = db.get<{ id: number }>("SELECT id FROM users WHERE username = 'zhaoqiang'")?.id ?? null;
    for (const sku of skus) {
      const demand = dailyDemand.get(sku.id) ?? 0.2;
      const target = Math.max(20, Math.round(demand * rng.float(25, 70)));
      const split = rng.float(0.45, 0.75);
      const whs: Array<[string, number]> = [
        ['SZ-QH', Math.round(target * split)],
        ['DG-CL', Math.round(target * (1 - split))],
      ];
      if (rng.chance(0.4) && demand > 1) whs.push([rng.pick(['US-NJ', 'US-LA']), Math.round(demand * rng.float(20, 45))]);
      if (rng.chance(0.2) && demand > 1) whs.push(['DE-FRA', Math.round(demand * rng.float(20, 45))]);
      for (const [code, qty] of whs) {
        if (qty <= 0) continue;
        // spread over 1-4 lots received within the last 100 days with small cost drift
        const lots = rng.int(1, 4);
        let left = qty;
        for (let i = 1; i <= lots; i++) {
          const q = i === lots ? left : Math.round((qty / lots) * rng.float(0.7, 1.3));
          left -= q;
          if (q <= 0) continue;
          const daysAgo = rng.int(5, 100);
          postMovement(db, {
            sku_id: sku.id,
            warehouse_id: whId[code]!,
            qty: q,
            type: 'opening',
            ref_type: 'opening',
            ref_id: null,
            unit_cost: Math.round(sku.unit_cost * rng.float(0.95, 1.06) * 100) / 100,
            lot_no: `L${addDays(today, -daysAgo).replace(/-/g, '')}-${sku.id}-${i}`,
            occurred_at: `${addDays(today, -daysAgo)}T08:00:00.000Z`,
            created_by: zhao,
            remark: '期初库存',
          });
        }
      }
    }

    seedDocuments(ctx, whId, zhao);
  },
};

/** 演示单据：出入库 / 调拨 / 盘点 / 调整 / 质检 / AWD —— 全部真实过账。 */
function seedDocuments(ctx: SeedContext, whId: Record<string, number>, userId: number | null): void {
  const { db, rng, today } = ctx;
  const skus = db.all<{ id: number; qty: number }>('SELECT sku_id AS id, available AS qty FROM stock WHERE warehouse_id = ? AND available > 80 ORDER BY sku_id', whId['SZ-QH']!);
  const pick = () => rng.pick(skus);
  const at = (daysAgo: number) => `${addDays(today, -daysAgo)}T${String(rng.int(8, 17)).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}:00.000Z`;
  const user = { id: userId ?? 1, via: 'session' } as never;

  // 调拨单：深圳前海仓 → 东莞常平仓 / 美国海外仓
  const transferDefs: Array<[string, string, number]> = [
    ['in_transit', 'DG-CL', 2],
    ['received', 'DG-CL', 12],
    ['received', 'US-NJ', 25],
    ['approved', 'US-LA', 4],
    ['pending_approval', 'DE-FRA', 1],
    ['received', 'US-LA', 40],
  ];
  transferDefs.forEach(([status, toCode, daysAgo], i) => {
    const items = rng.pickMany(skus, rng.int(1, 3)).map((s) => ({ sku_id: s.id, qty: Math.min(s.qty / 4, rng.int(10, 60)), unit_cost: db.get<{ unit_cost: number }>('SELECT unit_cost FROM skus WHERE id = ?', s.id)!.unit_cost }));
    const row = db.insert<{ id: number }>('transfer_orders', { doc_no: `DB2611${String(i + 1).padStart(3, '0')}`, status: 'draft', from_warehouse_id: whId['SZ-QH'], to_warehouse_id: whId[toCode], items, category: toCode.startsWith('US') || toCode.startsWith('DE') ? 'overseas' : 'transfer', reason: toCode.startsWith('US') || toCode.startsWith('DE') ? '海外仓备货' : '仓间调拨', created_by: userId, notes: '', created_at: at(daysAgo + 6) } as Record<string, unknown>);
    if (status === 'draft' || status === 'pending_approval' || status === 'approved') {
      db.run("UPDATE transfer_orders SET status = ?, approved_at = ? WHERE id = ?", status, status === 'pending_approval' ? null : at(daysAgo + 5), row.id);
      return;
    }
    postMovements(db, items.map((it) => ({ sku_id: it.sku_id, warehouse_id: whId['SZ-QH']!, qty: -it.qty, type: 'transfer_out', ref_type: 'transfer_orders', ref_id: row.id, occurred_at: at(daysAgo + 4), created_by: userId, remark: '调拨出库' })));
    if (status === 'received') {
      postMovements(db, items.map((it) => ({ sku_id: it.sku_id, warehouse_id: whId[toCode]!, qty: it.qty, type: 'transfer_in', ref_type: 'transfer_orders', ref_id: row.id, unit_cost: it.unit_cost, occurred_at: at(daysAgo), created_by: userId, remark: '调拨入库' })));
      db.run("UPDATE transfer_orders SET status = 'received', approved_at = ?, shipped_at = ?, received_at = ? WHERE id = ?", at(daysAgo + 5), at(daysAgo + 4), at(daysAgo), row.id);
    } else {
      db.run("UPDATE transfer_orders SET status = 'in_transit', approved_at = ?, shipped_at = ?, tracking_no = ? WHERE id = ?", at(daysAgo + 5), at(daysAgo + 4), `TR${rng.int(100000000, 999999999)}`, row.id);
      for (const it of items) db.run('UPDATE stock SET in_transit = in_transit + ? WHERE sku_id = ? AND warehouse_id = ?', it.qty, it.sku_id, whId[toCode]!);
    }
  });

  // 其他入库 / 出库单
  for (let i = 0; i < 4; i++) {
    const s = pick();
    const qty = rng.int(5, 40);
    const row = db.insert<{ id: number }>('stock_in_orders', { doc_no: `RK2611${String(i + 1).padStart(3, '0')}`, status: 'posted', warehouse_id: whId['SZ-QH'], category: rng.pick(['purchase_return', 'return', 'other']), reason: rng.pick(['供应商补发', '买家退货入库', '样品退回']), items: [{ sku_id: s.id, qty }], created_by: userId, posted_at: at(rng.int(3, 40)) });
    postMovement(db, { sku_id: s.id, warehouse_id: whId['SZ-QH']!, qty, type: 'other_in', ref_type: 'stock_in_orders', ref_id: row.id, occurred_at: at(rng.int(3, 40)), created_by: userId });
  }
  for (let i = 0; i < 4; i++) {
    const s = pick();
    const qty = rng.int(2, 15);
    const row = db.insert<{ id: number }>('stock_out_orders', { doc_no: `CK2611${String(i + 1).padStart(3, '0')}`, status: i === 3 ? 'pending_approval' : 'posted', warehouse_id: whId['SZ-QH'], category: rng.pick(['sample', 'use', 'loss']), reason: rng.pick(['拍摄样品', '运营领用', '包装破损']), items: [{ sku_id: s.id, qty }], created_by: userId, posted_at: i === 3 ? null : at(rng.int(2, 30)) });
    if (i < 3) postMovement(db, { sku_id: s.id, warehouse_id: whId['SZ-QH']!, qty: -qty, type: 'other_out', ref_type: 'stock_out_orders', ref_id: row.id, occurred_at: at(rng.int(2, 30)), created_by: userId });
  }

  // 库存调整单（已过账 + 待审批）
  for (let i = 0; i < 5; i++) {
    const s = pick();
    const delta = rng.chance(0.5) ? -rng.int(1, 6) : rng.int(1, 6);
    const row = db.insert<{ id: number }>('adjustment_orders', { doc_no: `TZ2611${String(i + 1).padStart(3, '0')}`, status: i === 4 ? 'pending_approval' : 'posted', warehouse_id: whId['SZ-QH'], category: rng.pick(['damage', 'loss', 'system']), reason: rng.pick(['运输破损', '盘点差异校正', '系统数量校正']), items: [{ sku_id: s.id, qty: delta }], created_by: userId, posted_at: i === 4 ? null : at(rng.int(5, 50)) });
    if (i < 4) postMovement(db, { sku_id: s.id, warehouse_id: whId['SZ-QH']!, qty: delta, type: 'adjust', ref_type: 'adjustment_orders', ref_id: row.id, occurred_at: at(rng.int(5, 50)), created_by: userId });
  }

  // 盘点单：2 张已完成（含差异）、1 张盘点中、1 张待盘点
  for (let i = 0; i < 4; i++) {
    const lines = rng.pickMany(skus, rng.int(4, 8));
    const items = lines.map((s) => ({ sku_id: s.id, system_qty: s.qty, counted_qty: i < 2 ? Math.max(0, s.qty + rng.pick([-2, -1, 0, 0, 1, 2])) : i === 2 ? (rng.chance(0.5) ? s.qty : null) : null }));
    const row = db.insert<{ id: number }>('stocktaking_orders', { doc_no: `PD2611${String(i + 1).padStart(3, '0')}`, warehouse_id: whId[i % 2 === 0 ? 'SZ-QH' : 'DG-CL']!, status: i < 2 ? 'completed' : i === 2 ? 'counting' : 'pending', items, started_at: i === 3 ? null : at(i + 1), completed_at: i < 2 ? at(i) : null, counted_by: i === 3 ? null : userId, total_items: items.length, diff_items: items.filter((it) => it.counted_qty !== null && it.counted_qty !== it.system_qty).length, diff_rate: 0 });
    db.run('UPDATE stocktaking_orders SET diff_rate = ROUND(diff_items * 1.0 / total_items, 4) WHERE id = ?', row.id);
    if (i < 2) {
      const wh = whId[i % 2 === 0 ? 'SZ-QH' : 'DG-CL']!;
      postMovements(db, items.filter((it) => it.counted_qty !== it.system_qty).map((it) => ({ sku_id: it.sku_id, warehouse_id: wh, qty: (it.counted_qty as number) - it.system_qty, type: (it.counted_qty as number) > it.system_qty ? 'count_gain' : 'count_loss', ref_type: 'stocktaking_orders', ref_id: row.id, occurred_at: at(i), created_by: userId, remark: '盘点差异' })));
    }
  }

  // 质检：待检 / 合格 / 部分不合格
  for (let i = 0; i < 8; i++) {
    const s = pick();
    const qty = rng.int(10, 60);
    const status = i < 3 ? 'pending' : i < 6 ? 'passed' : 'partial';
    const failed = status === 'partial' ? rng.int(1, Math.floor(qty / 3)) : 0;
    const wh = whId['SZ-QH']!;
    postMovement(db, { sku_id: s.id, warehouse_id: wh, qty: -qty, type: 'other_out', ref_type: 'quality_check', ref_id: 0, occurred_at: at(i + 1), created_by: userId, remark: '待检' });
    postMovement(db, { sku_id: s.id, warehouse_id: wh, qty, type: 'other_in', bucket: 'locked', ref_type: 'quality_check', ref_id: 0, occurred_at: at(i + 1), created_by: userId, remark: '待检' });
    const row = db.insert<{ id: number }>('quality_checks', { qc_no: `QC2611${String(i + 1).padStart(3, '0')}`, warehouse_id: wh, sku_id: s.id, qty, passed_qty: status === 'pending' ? 0 : qty - failed, failed_qty: failed, status, source_type: 'purchase_order', inspector_id: status === 'pending' ? null : userId, inspected_at: status === 'pending' ? null : at(i), notes: '' });
    if (status !== 'pending') {
      postMovement(db, { sku_id: s.id, warehouse_id: wh, qty: -qty, type: 'other_out', bucket: 'locked', ref_type: 'quality_check', ref_id: row.id, occurred_at: at(i), created_by: userId });
      postMovement(db, { sku_id: s.id, warehouse_id: wh, qty: qty - failed, type: 'other_in', ref_type: 'quality_check', ref_id: row.id, occurred_at: at(i), created_by: userId });
      if (failed) postMovement(db, { sku_id: s.id, warehouse_id: wh, qty: failed, type: 'damage_in', bucket: 'damaged', ref_type: 'quality_check', ref_id: row.id, occurred_at: at(i), created_by: userId });
    }
  }

  // AWD 任务（入库 / 出库）
  const stores = ctx.shared.stores as Array<{ id: number }>;
  for (let i = 0; i < 5; i++) {
    const inbound = i % 2 === 0;
    const items = rng.pickMany(skus, rng.int(1, 3)).map((s) => ({ sku_id: s.id, qty: rng.int(20, 80) }));
    db.insert('awd_tasks', { task_no: `AWD2611${String(i + 1).padStart(3, '0')}`, store_id: rng.pick(stores).id, type: inbound ? 'inbound' : 'outbound', status: rng.pick(inbound ? ['requested', 'processing', 'shipped', 'received'] : ['requested', 'shipped', 'closed']), items, tracking_no: rng.chance(0.6) ? `AWD${rng.int(10000000, 99999999)}` : null, requested_at: at(rng.int(1, 30)), notes: '' });
  }
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default seed;
