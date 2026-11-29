import type { SeedDef } from '../../db/seed.ts';
import { buildPublishDrafts } from './drafts.ts';
import { postMovement } from '../inventory/stock.ts';
const seed: SeedDef = {
  order: 120,
  description: '多平台：刊登任务各阶段 / 库存映射 / 平台仓流转',
  run({ db, now }) {
    for (const platform of ['amazon', 'temu', 'tiktok', 'shopify'])
      db.insert('publish_templates', {
        name: `${platform} 默认刊登模板`,
        platform,
        title_suffix: '',
        description: '请补充经过核实的产品描述。',
      });
    const wh = db.findOne<any>('warehouses', { is_default: true });
    const stores = db.find<any>('stores');
    const skus = db.find<any>('skus', {limit:3});
    if (wh)
      for (const s of stores) {
        db.insert('platform_stock_rules', {
          store_id: s.id,
          name: `${s.code} 库存映射`,
          warehouse_id: wh.id,
          safety_qty: 5,
          ratio: 1,
          enabled: false,
        });
        const template = db.findOne<any>('publish_templates',{platform:s.platform});
        if (template && skus.length === 3) {
          for (const [index,status] of ['draft','draft_ready','local_created'].entries()) {
            const task = db.insert<any>('publish_tasks',{store_id:s.id,template_id:template.id,sku_ids:[skus[index].id],status:'draft',mode:'demo',created_by:1});
            if (status === 'draft') continue;
            const drafts = buildPublishDrafts(db,task);
            if (status === 'local_created') {
              for (const draft of drafts) {
                if (db.findOne('listings',{store_id:s.id,msku:draft.msku})) throw new Error('模拟刊登 MSKU 与初始数据重复');
                db.insert('listings',draft);
              }
            }
            db.update('publish_tasks',task.id,{drafts,status});
          }
        }
        db.insert('platform_sync_runs',{store_id:s.id,kind:'listings',status:'demo_only',count:db.count('listings',{store_id:s.id}),message:'模拟同步记录：仅核对本地资料，没有调用外部平台',mode:'demo',created_by:1});
      }
    const destination = db.find<any>('warehouses').find((w:any)=>w.id !== wh?.id && ['overseas','platform'].includes(w.type)) ?? db.find<any>('warehouses').find((w:any)=>w.id!==wh?.id);
    const stock = wh ? db.find<any>('stock',{where:{warehouse_id:wh.id}}).find((row:any)=>row.available-row.reserved>=5) : undefined;
    if (wh && destination && stock && stores.length) {
      for (const status of ['draft','in_transit','received']) {
        const row=db.insert<any>('platform_stocking',{store_id:stores.at(-1).id,name:`模拟平台仓备货-${status}`,warehouse_id:destination.id,source_warehouse_id:wh.id,sku_id:stock.sku_id,qty:2,status:'draft'});
        if (status === 'draft') continue;
        const issued = postMovement(db,{sku_id:stock.sku_id,warehouse_id:wh.id,qty:-2,type:'overseas_out',ref_type:'platform_stocking',ref_id:row.id,occurred_at:now,remark:'模拟平台仓备货出库'});
        db.run('INSERT INTO stock(sku_id,warehouse_id,in_transit) VALUES(?,?,?) ON CONFLICT(sku_id,warehouse_id) DO UPDATE SET in_transit=in_transit+excluded.in_transit',stock.sku_id,destination.id,2);
        db.update('platform_stocking',row.id,{status:'in_transit',shipped_at:now,unit_cost_cny:issued.cost/2});
        if (status === 'received') {
          postMovement(db,{sku_id:stock.sku_id,warehouse_id:destination.id,qty:2,type:'overseas_in',unit_cost:issued.cost/2,ref_type:'platform_stocking',ref_id:row.id,occurred_at:now,remark:'模拟平台仓备货签收'});
          db.run('UPDATE stock SET in_transit=in_transit-? WHERE sku_id=? AND warehouse_id=?',2,stock.sku_id,destination.id);
          db.update('platform_stocking',row.id,{status:'received',received_at:now});
        }
      }
    }
  },
};
export default seed;
