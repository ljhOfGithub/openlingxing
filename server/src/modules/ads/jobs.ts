import type { JobDef } from '../../core/jobs.ts';
import { runAdRule } from './engine.ts';
export const jobs: JobDef[] = [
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
