import type { SeedContext, SeedDef } from '../../db/seed.ts';
import { nextNo } from '../../db/seed.ts';
import { buildSuggestions } from './routes.ts';

/** 补货计划：从当前建议生成一个 FBA 快递计划与一个本地仓计划 */
const seed: SeedDef = {
  order: 66,
  description: '补货：补货计划',
  run(ctx) {
    const { db } = ctx;
    const zhao = db.get<{ id: number }>(
      "SELECT id FROM users WHERE username = 'chenjie'",
    )!.id;
    const today = new Date().toISOString().slice(0, 10);
    for (const [scope, channel, name] of [
      ['fba', 'express', 'FBA 断货风险紧急补货'],
      ['local', 'air', '深圳仓 11 月备货计划'],
    ] as const) {
      const rows = buildSuggestions(db, today, scope)
        .filter(
          (r) => r.stockout_risk === 'high' || r.stockout_risk === 'medium',
        )
        .slice(0, 12);
      const items = rows.map((r) => ({
        sku_id: r.sku_id,
        target_id: r.target_id,
        target_name: r.target_name,
        qty:
          r.channels.find((c) => c.channel === channel)?.suggest_qty ??
          r.base_qty,
        channel,
      }));
      if (!items.length) continue;
      db.insert('replenishment_plans', {
        plan_no: nextNo(db, 'replenishment_plan', 'BH', 6, '26'),
        name,
        scope,
        channel,
        items,
        status: 'open',
        created_by: zhao,
        notes: '由补货建议自动生成',
      });
    }
    // a few per-sku parameter overrides
    const skus = db.all<{ id: number }>(
      'SELECT id FROM skus ORDER BY id LIMIT 5',
    );
    for (const s of skus)
      db.insert('sku_replenish_settings', {
        sku_id: s.id,
        scope_key: 'fba',
        safety_stock_days: 20,
        target_cover_days: 60,
        notes: '爆款：提高安全库存',
      });
  },
};

export default seed;
