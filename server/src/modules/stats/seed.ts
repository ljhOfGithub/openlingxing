import type { SeedDef } from '../../db/seed.ts';
const seed: SeedDef = {
  order: 115,
  description: '统计：自定义报表',
  run({ db }) {
    db.insert('custom_reports', {
      name: '按 SKU 分析销售及广告效率',
      dimension: 'sku',
      metrics: ['units', 'sales', 'ad_spend', 'acos'],
      filters: {},
      created_by: 1,
    });
  },
};
export default seed;
