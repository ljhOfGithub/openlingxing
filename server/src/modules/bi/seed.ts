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
      ['采购概览', 'purchase', 'supplier'],
      ['利润日度', 'profit', 'day'],
    ]) {
      const d = db.insert<any>('bi_datasets', {
        name,
        kind,
        dimension,
        created_by: 1,
      });
      {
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
    const source = db.insert<any>('bi_sources', {
      name: '区域销售模拟导入',
      kind: 'upload',
      columns: ['区域', '销售额', '件数'],
      rows: [
        { 区域: '华东', 销售额: '12000', 件数: '150' },
        { 区域: '华南', 销售额: '9000', 件数: '110' },
        { 区域: '华东', 销售额: '6000', 件数: '75' },
        { 区域: '华北', 销售额: '7500', 件数: '92' },
      ],
      created_by: 1,
    });
    const imported = db.insert<any>('bi_datasets', {
      name: '区域销售模拟数据集',
      kind: 'upload',
      source_id: source.id,
      dimension: '区域',
      created_by: 1,
    });
    const chart = db.insert<any>('bi_charts', {
      name: '模拟导入区域销售',
      dataset_id: imported.id,
      dimension: '区域',
      metric: '销售额',
      chart_type: 'bar',
      created_by: 1,
    });
    ids.push(chart.id);
    db.insert('bi_dashboards', {
      name: '经营驾驶舱',
      chart_ids: ids,
      created_by: 1,
    });
  },
};
export default seed;
