import type { SeedDef } from '../../db/seed.ts';
const seed: SeedDef = {
  order: 90,
  description: '客服：邮件 / 评论 / 买家之声 / 工单',
  run({ db, rng, today }) {
    for (const store of db.find<any>('stores')) {
      const orders = db.find<any>('orders', {
        where: { store_id: store.id },
        limit: 12,
      });
      for (const [i, o] of orders.entries()) {
        db.insert('cs_messages', {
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
        if (i < 3)
          db.insert('cs_tickets', {
            store_id: store.id,
            order_id: o.id,
            subject: '买家售后咨询',
            description: '需要核实商品使用或配送情况',
            priority: i === 0 ? 'high' : 'normal',
          });
      }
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
