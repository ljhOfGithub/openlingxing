import type { SeedDef } from '../../db/seed.ts';
import { MODELS, scanWarnings } from './engine.ts';
const seed: SeedDef = {
  order: 110,
  after({db}){scanWarnings(db);},
  description: '预警：模型 / 规则 / 首次扫描',
  run({ db }) {
    for (const m of MODELS)
      db.insert('warning_rules', {
        name: m.label,
        model_code: m.code,
        threshold: m.threshold,
        enabled: true,
      });
    scanWarnings(db);
  },
};
export default seed;
