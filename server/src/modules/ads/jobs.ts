import type { JobDef } from '../../core/jobs.ts';
import { runAdRule, runDayparting } from './engine.ts';
export const jobs: JobDef[] = [
  {
    key: 'ads.dayparting',
    name: '按UTC小时运行已启用的分时策略',
    intervalSeconds: 60,
    run({ db, log }) {
      let n = 0;
      for (const strategy of db.find<any>('ad_dayparting', {
        where: { enabled: true },
      }))
        n += runDayparting(db, strategy).changed;
      log(`分时策略更新 ${n} 个投放。`);
    },
  },
  {
    key: 'ads.rules',
    name: '运行已启用的本地广告规则',
    intervalSeconds: 3600,
    run({ db, log }) {
      let n = 0;
      for (const r of db.find<any>('ad_rules', { where: { enabled: true } }))
        n += runAdRule(db, r).changed;
      log(`本地规则更新 ${n} 个投放。`);
    },
  },
];
