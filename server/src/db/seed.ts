import type { Db } from './db.ts';
import { Rng } from './random.ts';

export interface SeedContext {
  db: Db;
  rng: Rng;
  /** today (YYYY-MM-DD, UTC) */
  today: string;
  now: string;
  /** how many days of history the demo data covers */
  days: number;
  /** cross-module hand-off area (e.g. the daily sales matrix produced by the sales seed) */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  shared: Record<string, any>;
}

export interface SeedDef {
  order: number;
  description?: string;
  /** full demo data – only runs with the demo seed */
  run(ctx: SeedContext): void;
  /** reference rows that must exist even without demo data (idempotent) */
  ensure?(db: Db): void;
  /** 在所有模块完成种子后核对跨模块关联和派生统计。 */
  after?(ctx:SeedContext):void;
}

export interface SeedResult {
  ran: string[];
  ms: number;
}

/** Allocate the next number for a document series, e.g. `nextNo(db, 'purchase_order', 'PO')` → PO000001. */
export function nextNo(db: Db, key: string, prefix: string, width = 6, datePrefix = ''): string {
  return db.tx(() => {
    const row = db.get<{ value: number }>('SELECT value FROM sequences WHERE key = ?', key);
    const value = (row?.value ?? 0) + 1;
    if (row) db.run('UPDATE sequences SET value = ? WHERE key = ?', value, key);
    else db.run('INSERT INTO sequences (key, value) VALUES (?, ?)', key, value);
    return `${prefix}${datePrefix}${String(value).padStart(width, '0')}`;
  });
}

export function resetSequences(db: Db): void {
  db.run('DELETE FROM sequences');
}

export function runSeed(db: Db, seeds: SeedDef[], opts: { today?: string; days?: number } = {}): SeedResult {
  const started = Date.now();
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const ctx: SeedContext = {
    db,
    rng: new Rng(20261129),
    today,
    now: new Date().toISOString(),
    days: opts.days ?? 120,
    shared: {},
  };
  const ran: string[] = [];
  for (const seed of [...seeds].sort((a, b) => a.order - b.order)) {
    const t0 = Date.now();
    db.tx(() => seed.run(ctx));
    ran.push(`${seed.description ?? `seed#${seed.order}`} (${Date.now() - t0}ms)`);
  }
  for(const seed of [...seeds].sort((a,b)=>a.order-b.order))if(seed.after)db.tx(()=>seed.after!(ctx));
  return { ran, ms: Date.now() - started };
}

/** Run every module's `ensure` (idempotent reference data). */
export function runEnsure(db: Db, seeds: SeedDef[]): void {
  for (const seed of seeds) {
    const ensure = seed.ensure;
    if (ensure) db.tx(() => ensure(db));
  }
}
