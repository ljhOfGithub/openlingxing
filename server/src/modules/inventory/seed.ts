import type { SeedContext, SeedDef } from '../../db/seed.ts';
import { postMovement } from './stock.ts';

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
  },
};

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default seed;
