/**
 * Declarative table definitions. Every module lists its tables in `schema.ts`
 * via `defineTable()`; the migration step creates missing tables and adds
 * missing columns, so there are no hand-written migration files.
 *
 * Column SQL conventions understood by the DAO:
 *   JSON     – serialised with JSON.stringify / parsed on read
 *   BOOLEAN  – true/false ↔ 1/0
 *   INTEGER / REAL / NUMERIC – numbers
 *   TEXT (and anything else) – strings (Date → ISO string)
 */
export type ColumnKind = 'json' | 'bool' | 'number' | 'string' | 'raw';

export interface TableDef {
  name: string;
  /** column name → SQL type/constraints (without the primary key column unless `primaryKey` names it) */
  columns: Record<string, string>;
  /** default `id` (autoincrement). Use an array for composite keys (no `id` column is created). */
  primaryKey?: string | string[];
  /** extra indexes, either `"col_a,col_b"` on this table or full SQL starting with CREATE */
  indexes?: string[];
  /** unique constraints as column lists */
  unique?: string[][];
  /** add created_at / updated_at (default true) */
  timestamps?: boolean;
  comment?: string;
}

export function defineTable(def: TableDef): TableDef {
  return def;
}

export function columnKind(sql: string): ColumnKind {
  const type = sql.trim().split(/\s+/)[0]!.toUpperCase();
  if (type === 'JSON') return 'json';
  if (type === 'BOOLEAN' || type === 'BOOL') return 'bool';
  if (/INT|REAL|NUMERIC|DECIMAL|FLOAT|DOUB|BOOLEAN/.test(type)) return 'number';
  if (type === 'BLOB') return 'raw';
  return 'string';
}

function pkColumns(def: TableDef): string[] | null {
  if (def.primaryKey === undefined || def.primaryKey === 'id') return null;
  return Array.isArray(def.primaryKey) ? def.primaryKey : [def.primaryKey];
}

export function tableHasAutoId(def: TableDef): boolean {
  return def.primaryKey === undefined || def.primaryKey === 'id';
}

export function createTableSql(def: TableDef): string {
  const pk = pkColumns(def);
  const lines: string[] = [];
  if (!pk) lines.push('"id" INTEGER PRIMARY KEY AUTOINCREMENT');
  for (const [name, sql] of Object.entries(def.columns)) lines.push(`"${name}" ${sql}`);
  if (def.timestamps !== false) {
    lines.push(`"created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
    lines.push(`"updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
  }
  if (pk) {
    if (Array.isArray(def.primaryKey)) lines.push(`PRIMARY KEY (${def.primaryKey.map((c) => `"${c}"`).join(', ')})`);
  }
  for (const u of def.unique ?? []) lines.push(`UNIQUE (${u.map((c) => `"${c}"`).join(', ')})`);
  return `CREATE TABLE IF NOT EXISTS "${def.name}" (\n  ${lines.join(',\n  ')}\n)`;
}

export function indexSql(def: TableDef): string[] {
  const out: string[] = [];
  for (const idx of def.indexes ?? []) {
    if (/^CREATE\s+(UNIQUE\s+)?INDEX/i.test(idx)) out.push(idx.replace(/IF NOT EXISTS/i, '').replace(/^CREATE\s+(UNIQUE\s+)?INDEX/i, (m, u) => `CREATE ${u ?? ''}INDEX IF NOT EXISTS`));
    else {
      const uniq = idx.startsWith('!') ? 'UNIQUE ' : '';
      const cols = uniq ? idx.slice(1) : idx;
      const name = `idx_${def.name}_${cols.replace(/[",\s]+/g, '_')}`.slice(0, 120);
      out.push(`CREATE ${uniq}INDEX IF NOT EXISTS "${name}" ON "${def.name}" (${cols})`);
    }
  }
  if (def.unique) {
    for (const u of def.unique) {
      const name = `uidx_${def.name}_${u.join('_')}`.slice(0, 120);
      out.push(`CREATE UNIQUE INDEX IF NOT EXISTS "${name}" ON "${def.name}" (${u.map((c) => `"${c}"`).join(', ')})`);
    }
  }
  return out;
}

/** All column names incl. id / timestamps – used for validating query fields. */
export function tableColumns(def: TableDef): string[] {
  const cols = tableHasAutoId(def) ? ['id'] : [];
  return [...cols, ...Object.keys(def.columns), ...(def.timestamps === false ? [] : ['created_at', 'updated_at'])];
}

export function columnKinds(def: TableDef): Record<string, ColumnKind> {
  const kinds: Record<string, ColumnKind> = { id: 'number', created_at: 'string', updated_at: 'string' };
  for (const [name, sql] of Object.entries(def.columns)) kinds[name] = columnKind(sql);
  return kinds;
}
