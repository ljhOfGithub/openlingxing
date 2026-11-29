import type { SeedDef } from '../../db/seed.ts';
const seed: SeedDef = {
  order: 100,
  description: '运营工具：排名 / 竞品 / 调价规则',
  run({ db, rng, today }) {
    for (const l of db.find<any>('listings', { limit: 20 })) {
      const m = db.insert<any>('keyword_monitors', {
        store_id: l.store_id,
        asin: l.asin,
        keyword: rng.pick([
          'storage organizer',
          'camping light',
          'kitchen tools',
        ]),
        mode: 'demo',
      });
      for (let d = 0; d < 14; d++)
        db.insert('keyword_rank_history', {
          monitor_id: m.id,
          date: new Date(Date.parse(today) - d * 86400000)
            .toISOString()
            .slice(0, 10),
          organic_rank: rng.int(3, 80),
          sponsored_rank: rng.int(1, 15),
          source: 'demo',
        });
      const cp = db.insert<any>('competitors', {
        store_id: l.store_id,
        asin: `DEMO${String(l.id).padStart(6, '0')}`,
        title: `演示竞品 ${l.title}`,
        price: Math.round(l.price * 1.05 * 100) / 100,
        rating: 4.2,
        reviews_count: rng.int(10, 500),
        bsr: rng.int(100, 10000),
        launch_date: today,
        mode: 'demo',
      });
      db.insert('repricer_rules', {
        store_id: l.store_id,
        listing_id: l.id,
        name: `${l.msku} 价格范围保护`,
        min_price: Math.round(l.price * 0.95 * 100) / 100,
        max_price: Math.round(l.price * 1.2 * 100) / 100,
        competitor_id: cp.id,
        enabled: false,
      });
    }
    for (const [index,title] of ['折叠收纳盒外观示例','便携水杯外观示例','露营照明灯外观示例','桌面支架外观示例','宠物饮水器外观示例'].entries())
      db.insert('patent_records',{number:`DEMO-PATENT-${String(index+1).padStart(3,'0')}`,title:`模拟专利记录：${title}（非真实检索结果）`,country:['CN','US','EU'][index%3],applicant:'演示申请人（虚构）',status:index%2?'模拟审查中':'模拟已登记',source:'demo'});
  },
};
export default seed;
