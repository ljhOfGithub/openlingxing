import type { SeedDef } from '../../db/seed.ts';
import { nextNo } from '../../db/seed.ts';
import { postMovement } from '../inventory/stock.ts';
const seed: SeedDef = {
  order: 90,
  description: '客服：邮件 / 评论 / 买家之声 / 工单',
  run({ db, rng, today, now }) {
    for (const store of db.find<any>('stores')) {
      const orders = db.find<any>('orders', {
        where: { store_id: store.id },
        limit: 12,
      });
      for (const [i, o] of orders.entries()) {
        const message = db.insert<any>('cs_messages', {
          store_id: store.id,
          order_id: o.id,
          thread_id: `THREAD-${o.id}`,
          subject: rng.pick([
            'Order delivery question',
            'Product size inquiry',
            '商品使用咨询',
          ]),
          body: rng.pick([
            'Could you check the delivery status of my order?',
            '请问如何清洁这个产品？',
            'The package arrived damaged. Please help.',
          ]),
          buyer_email: o.buyer_email,
          status: i % 3 ? 'unread' : 'read',
          mode: 'demo',
        });
        if (i === 0) {
          db.insert('cs_messages',{store_id:store.id,order_id:o.id,thread_id:message.thread_id,subject:`Re: ${message.subject}`,body:'模拟回复：已登记配送咨询，请在订单详情查看进度。',buyer_email:o.buyer_email,direction:'outbound',status:'sent',sent_at:now,reply_to:message.id,created_by:1,mode:'demo'});
          db.update('cs_messages',message.id,{status:'replied',replied_at:now});
        }
        if (i < 3)
          db.insert('cs_tickets', {
            store_id: store.id,
            order_id: o.id,
            subject: '买家售后咨询',
            description: '需要核实商品使用或配送情况',
            priority: i === 0 ? 'high' : 'normal',
            status: i === 1 ? 'resolved' : 'open',
            ...(i === 1 ? {resolution:'模拟工单：产品使用说明已整理',resolved_at:now} : {}),
          });
      }
      const returnOrders = db.find<any>('orders',{where:{store_id:store.id,status:'shipped'},limit:2});
      const warehouse = db.findOne<any>('warehouses',{is_default:true});
      for (const [index,order] of returnOrders.entries()) {
        const item = db.findOne<any>('order_items',{order_id:order.id});
        if (!item) continue;
        const rma = db.insert<any>('rma_orders',{store_id:store.id,rma_no:nextNo(db,'rma','RMA'),order_id:order.id,sku_id:item.sku_id,qty:1,reason:'模拟售后：商品使用或包装问题',status:'requested',created_by:1});
        if (index === 1 && warehouse) {
          postMovement(db,{sku_id:item.sku_id,warehouse_id:warehouse.id,qty:1,unit_cost:item.unit_cost_cny,type:'return_in',ref_type:'rma',ref_id:rma.id,occurred_at:now,remark:'模拟退货签收入库'});
          db.update('rma_orders',rma.id,{status:'received',warehouse_id:warehouse.id,received_at:now});
        }
      }
      if (orders[0]) db.insert('customer_invoices',{store_id:store.id,order_id:orders[0].id,invoice_no:nextNo(db,'invoice','INV'),company:`模拟买家公司 ${store.code}`,vat_no:`DEMO-VAT-${store.id}`,address:'演示地址（非真实客户资料）'});
      for (const l of db.find<any>('listings', {
        where: { store_id: store.id },
        limit: 8,
      })) {
        const rating = rng.int(1, 5);
        db.insert('reviews', {
          store_id: store.id,
          listing_id: l.id,
          asin: l.asin,
          rating,
          title: rating >= 4 ? 'Great product' : 'Needs improvement',
          content:
            rating >= 4
              ? 'Good quality and great value.'
              : 'Package was broken and delivery was late.',
          review_date: today,
          sentiment:
            rating <= 2 ? 'negative' : rating >= 4 ? 'positive' : 'neutral',
          topics: ['quality', 'delivery'],
        });
        db.insert('buyer_voice', {
          store_id: store.id,
          asin: l.asin,
          ncx_rate: rng.float(0.01, 0.12),
          orders: rng.int(20, 300),
          returns: rng.int(0, 15),
          health: rng.pick(['good', 'fair', 'poor']),
          reason: '包装 / 尺寸',
          date: today,
        });
      }
      db.insert('care_rules', {
        store_id: store.id,
        name: '发货后使用关怀',
        delay_days: 3,
        subject: 'Your order {{order_no}}',
        body: 'Hello {{buyer_name}}, please contact us if you need help with your order.',
        enabled: true,
      });
    }
  },
};
export default seed;
