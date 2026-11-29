import type { SeedDef } from '../../db/seed.ts';
const seed: SeedDef = {
  order: 120,
  description: '多平台：刊登模板 / 库存映射规则',
  run({ db }) {
    for (const platform of ['amazon', 'temu', 'tiktok', 'shopify'])
      db.insert('publish_templates', {
        name: `${platform} 默认刊登模板`,
        platform,
        title_suffix: '',
        description: '请补充经过核实的产品描述。',
      });
    const wh = db.findOne<any>('warehouses', { is_default: true });
    if (wh)
      for (const s of db.find<any>('stores'))
        db.insert('platform_stock_rules', {
          store_id: s.id,
          name: `${s.code} 库存映射`,
          warehouse_id: wh.id,
          safety_qty: 5,
          ratio: 1,
          enabled: false,
        });
  },
};
export default seed;
