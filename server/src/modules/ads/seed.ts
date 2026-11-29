import type { SeedDef } from '../../db/seed.ts';
const seed: SeedDef = {
  order: 70,
  description: '广告：活动 / 投放 / 搜索词 / 小时数据 / AMC 匿名事件',
  run({ db, rng, today }) {
    for (const store of db.find<any>('stores', {
      where: { platform: 'amazon' },
    })) {
      const campaigns: number[] = [];
      for (const adType of ['SP', 'SB', 'SD', 'DSP']) {
        const c = db.insert<any>('ad_campaigns', {
          store_id: store.id,
          name: `${store.code} ${adType} 演示活动`,
          ad_type: adType,
          account_type: 'SC',
          daily_budget: rng.int(20, 80),
          currency: store.currency,
          status: 'enabled',
          mode: 'demo',
        });
        campaigns.push(c.id);
        const g = db.insert<any>('ad_groups', {
          store_id: store.id,
          campaign_id: c.id,
          name: `${adType} 核心词`,
          default_bid: 0.5,
        });
        for (const keyword of [
          'storage organizer',
          'kitchen storage',
          'home organizer',
        ]) {
          const t = db.insert<any>('ad_targets', {
            store_id: store.id,
            campaign_id: c.id,
            ad_group_id: g.id,
            target: keyword,
            target_type: 'keyword',
            match_type: 'exact',
            bid: 0.5,
            base_bid: 0.5,
          });
          for (let day = 0; day < 35; day++) {
            const date = new Date(Date.parse(today) - day * 86400000)
              .toISOString()
              .slice(0, 10);
            const impressions = rng.int(500, 8000),
              clicks = Math.round(impressions * rng.float(0.01, 0.06)),
              orders = Math.floor(clicks * rng.float(0.04, 0.18));
            db.insert('ad_stats', {
              store_id: store.id,
              campaign_id: c.id,
              ad_group_id: g.id,
              target_id: t.id,
              date,
              hour: rng.int(0, 23),
              search_term: `${keyword} ${rng.pick(['large', 'small', 'white', 'set'])}`,
              impressions,
              clicks,
              spend: Math.round(clicks * rng.float(0.3, 1.2) * 100) / 100,
              sales: Math.round(orders * rng.float(16, 39) * 100) / 100,
              orders,
              placement: rng.pick([
                'top_search',
                'rest_search',
                'product_page',
              ]),
              device: rng.pick(['desktop', 'mobile']),
            });
          }
        }
        db.insert('ad_dayparting', {
          store_id: store.id,
          campaign_id: c.id,
          name: `${adType} 分时策略（UTC）`,
          multipliers: Array.from({ length: 24 }, (_, hour) =>
            hour < 6 ? 0.5 : hour > 17 ? 1.2 : 1,
          ),
          enabled: false,
        });
      }
      db.insert('ad_rules', {
        store_id: store.id,
        name: '高 ACOS 暂停投放',
        metric: 'acos',
        operator: 'gt',
        threshold: 0.6,
        action: 'pause',
        min_clicks: 20,
        enabled: false,
      });
      for (const keyword of [
        'storage organizer',
        'kitchen storage',
        'home organizer',
      ])
        db.insert('ad_keyword_library', {
          store_id: store.id,
          keyword,
          category: '家居',
          search_volume: rng.int(1000, 50000),
          click_share: rng.float(0.01, 0.1),
          conversion_share: rng.float(0.01, 0.2),
          source: 'demo',
        });
      for (let person = 0; person < 50; person++) {
        const key = `demo-${store.id}-${person}`;
        const day = new Date(Date.parse(today) - rng.int(0, 29) * 86400000)
          .toISOString()
          .slice(0, 10);
        const channels = rng.pickMany(['SP', 'SB', 'SD'], rng.int(1, 3));
        for (const [i, type] of channels.entries())
          db.insert('amc_events', {
            store_id: store.id,
            person_key: key,
            ad_type: type,
            event_type: 'impression',
            occurred_at: `${day}T${String(8 + i).padStart(2, '0')}:00:00Z`,
            campaign_id: campaigns[i],
          });
        if (rng.chance(0.6))
          db.insert('amc_events', {
            store_id: store.id,
            person_key: key,
            ad_type: channels.at(-1),
            event_type: 'click',
            occurred_at: `${day}T12:00:00Z`,
          });
        if (rng.chance(0.25))
          db.insert('amc_events', {
            store_id: store.id,
            person_key: key,
            ad_type: channels.at(-1),
            event_type: 'purchase',
            occurred_at: `${day}T14:00:00Z`,
            revenue: rng.int(20, 70),
            new_to_brand: rng.chance(0.6),
          });
      }
      db.insert('amc_audiences', {
        store_id: store.id,
        name: '已曝光未购买',
        model: 'exposed_no_purchase',
        mode: 'local',
      });
    }
  },
};
export default seed;
