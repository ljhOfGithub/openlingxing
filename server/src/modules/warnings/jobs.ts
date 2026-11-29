import type { JobDef } from '../../core/jobs.ts';
import { scanWarnings } from './engine.ts';
export const jobs: JobDef[] = [
  {
    key: 'warnings.scan',
    name: '扫描经营预警',
    intervalSeconds: 900,
    run({ db, log }) {
      const result = scanWarnings(db);
      log(
        `扫描 ${result.models} 种模型，新增 ${result.created} 条预警，当前命中 ${result.active} 项。`,
      );
    },
  },
];
