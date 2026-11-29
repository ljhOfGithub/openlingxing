import type { Db } from '../../db/db.ts';
import { badRequest, conflict } from '../../lib/http.ts';
import { requireRow } from '../../lib/resource.ts';
import { postMovement } from '../inventory/stock.ts';

/** 自发货、波次及自动规则共用的本地库存过账，调用者将订单状态写入同一事务。 */
export function postOrderShipment(db: Db, orderId: number, userId?: number) {
  if (!db.has('stock') || !db.has('warehouses'))
    return {posted:false,mode:'demo_without_inventory',note:'当前仅加载销售模块，没有执行库存扣减'};
  return db.tx(() => {
    const order = requireRow(db,'orders',orderId);
    if (db.count('stock_movements',{ref_type:'sales_order',ref_id:String(orderId),type:'sale_out'}))
      throw conflict('该订单已经完成库存出库，不能重复过账');
    const warehouseId = order.warehouse_id ?? db.findOne<any>('warehouses',{is_default:true})?.id;
    if (!warehouseId) throw badRequest('请选择发货仓，或配置默认仓库');
    requireRow(db,'warehouses',warehouseId);
    const items = db.find<any>('order_items',{where:{order_id:orderId}});
    if (!items.length) throw badRequest('订单没有商品明细，不能发货');
    const quantities = new Map<number,number>();
    for (const item of items) {
      if (!Number.isInteger(item.qty) || item.qty <= 0 || !item.sku_id) throw badRequest('订单商品或数量不正确');
      quantities.set(item.sku_id,(quantities.get(item.sku_id)??0)+item.qty);
    }
    for (const [skuId,qty] of quantities) {
      const movement = postMovement(db,{sku_id:skuId,warehouse_id:warehouseId,qty:-qty,type:'sale_out',ref_type:'sales_order',ref_id:orderId,created_by:userId,remark:`自发货订单 ${order.order_no}`});
      for (const item of items.filter((r)=>r.sku_id===skuId))
        db.update('order_items',item.id,{unit_cost_cny:Math.round(movement.cost/qty*10000)/10000});
    }
    db.update('orders',orderId,{warehouse_id:warehouseId});
    return {posted:true,mode:'local',warehouse_id:warehouseId,qty:[...quantities.values()].reduce((a,b)=>a+b,0)};
  });
}
