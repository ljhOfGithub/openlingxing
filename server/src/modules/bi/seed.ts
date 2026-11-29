import type { SeedDef } from '../../db/seed.ts';
const seed: SeedDef = {
  order: 120,
  description: 'BI：数据集 / 图表 / 驾驶舱',
  run({ db }) {
    const ids: number[] = [];
    for (const [name, kind, dimension] of [
      ['销售日度表现', 'sales', 'day'],
      ['店铺销售', 'sales', 'store'],
      ['库存概览', 'inventory', 'sku'],
      ['采购概览', 'purchase', 'store'],
      ['利润日度', 'profit', 'day'],
    ]) {
      const d = db.insert<any>('bi_datasets', {
        name,
        kind,
        dimension,
        created_by: 1,
      });
      if (kind === 'sales') {
        const c = db.insert<any>('bi_charts', {
          name,
          dataset_id: d.id,
          dimension,
          chart_type: 'bar',
          metric: 'sales',
          created_by: 1,
        });
        ids.push(c.id);
      }
    }
    db.insert('bi_dashboards', {
      name: '经营驾驶舱',
      chart_ids: ids,
      created_by: 1,
    });
  },
};
export default seed;
