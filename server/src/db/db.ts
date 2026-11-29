/**
 * Thin, synchronous data-access layer over `node:sqlite`.
 *  - generic CRUD/find/paginate driven by the declarative table registry
 *  - raw SQL escape hatch (`all` / `get` / `run`) with a prepared-statement cache
 *  - re-entrant synchronous transactions (`tx`)
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { columnKinds, createTableSql, indexSql, tableColumns, tableHasAutoId, type ColumnKind, type TableDef } from './schema.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export type Op = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'notLike' | 'in' | 'notIn' | 'isNull' | 'isNotNull' | 'between';

export interface Cond {
  field: string;
  op?: Op;
  value?: unknown;
}
export interface OrCond {
  or: CondList;
}
export type CondList = Array<Cond | OrCond>;

export interface ListQuery {
  where?: CondList | Record<string, unknown>;
  orderBy?: string[];
  limit?: number;
  offset?: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

const SQL_OPS: Record<Op, string> = { eq: '=', ne: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'LIKE', notLike: 'NOT LIKE', in: 'IN', notIn: 'NOT IN', isNull: 'IS NULL', isNotNull: 'IS NOT NULL', between: 'BETWEEN' };

export function toConds(where?: ListQuery['where']): CondList {
  if (!where) return [];
  if (Array.isArray(where)) return where;
  return Object.entries(where).map(([field, value]) => ({ field, value }));
}

export class Db {
  readonly raw: DatabaseSync;
  private readonly tables = new Map<string, TableDef>();
  private readonly stmts = new Map<string, StatementSync>();
  private depth = 0;

  constructor(raw: DatabaseSync) {
    this.raw = raw;
  }

  // ── registry & migration ───────────────────────────────────────────────

  register(defs: TableDef[]): void {
    for (const d of defs) {
      if (this.tables.has(d.name)) throw new Error(`Duplicate table definition: ${d.name}`);
      this.tables.set(d.name, d);
    }
  }

  table(name: string): TableDef {
    const def = this.tables.get(name);
    if (!def) throw new Error(`Unknown table: ${name}`);
    return def;
  }

  tableNames(): string[] {
    return [...this.tables.keys()];
  }

  /** Whether a table from another (optional) module is present. */
  has(table: string): boolean {
    return this.tables.has(table);
  }

  /** Create missing tables/indexes and add missing columns. */
  migrate(): void {
    this.tx(() => {
      for (const def of this.tables.values()) {
        this.raw.exec(createTableSql(def));
        const info = this.raw.prepare(`PRAGMA table_info("${def.name}")`).all() as Array<{ name: string }>;
        const existing = new Set(info.map((c) => c.name));
        for (const [col, sql] of Object.entries(def.columns)) {
          if (!existing.has(col)) {
            this.raw.exec(`ALTER TABLE "${def.name}" ADD COLUMN "${col}" ${sql}`);
          }
        }
        for (const sql of indexSql(def)) this.raw.exec(sql);
      }
    });
  }

  /** Drop every registered table (used by `seed --reset`). */
  dropAll(): void {
    this.tx(() => {
      for (const name of this.tables.keys()) this.raw.exec(`DROP TABLE IF EXISTS "${name}"`);
    });
  }

  columns(table: string): string[] {
    return tableColumns(this.table(table));
  }

  kinds(table: string): Record<string, ColumnKind> {
    return columnKinds(this.table(table));
  }

  // ── raw SQL ────────────────────────────────────────────────────────────

  prepare(sql: string): StatementSync {
    let st = this.stmts.get(sql);
    if (!st) {
      st = this.raw.prepare(sql);
      if (this.stmts.size > 800) this.stmts.clear();
      this.stmts.set(sql, st);
    }
    return st;
  }

  all<T = Row>(sql: string, ...params: unknown[]): T[] {
    return this.prepare(sql).all(...(params as never[])) as T[];
  }

  get<T = Row>(sql: string, ...params: unknown[]): T | undefined {
    return this.prepare(sql).get(...(params as never[])) as T | undefined;
  }

  run(sql: string, ...params: unknown[]): { changes: number; lastInsertRowid: number } {
    const r = this.prepare(sql).run(...(params as never[]));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /**
   * Synchronous transaction. The callback must not await anything: with a
   * single connection an interleaved async continuation would escape the
   * transaction. Nested calls become savepoints.
   */
  tx<T>(fn: () => T): T {
    if (this.depth === 0) this.raw.exec('BEGIN IMMEDIATE');
    else this.raw.exec(`SAVEPOINT sp_${this.depth}`);
    this.depth++;
    try {
      const result = fn();
      if (result && typeof (result as unknown as PromiseLike<unknown>).then === 'function') {
        throw new Error('db.tx() callback must be synchronous – do not pass an async function');
      }
      this.depth--;
      if (this.depth === 0) this.raw.exec('COMMIT');
      else this.raw.exec(`RELEASE SAVEPOINT sp_${this.depth}`);
      return result;
    } catch (err) {
      this.depth--;
      if (this.depth === 0) this.raw.exec('ROLLBACK');
      else {
        this.raw.exec(`ROLLBACK TO SAVEPOINT sp_${this.depth}`);
        this.raw.exec(`RELEASE SAVEPOINT sp_${this.depth}`);
      }
      throw err;
    }
  }

  // ── value codecs ───────────────────────────────────────────────────────

  /** Value for a WHERE parameter: arrays stay arrays (handled by in/between), objects become JSON text, booleans 1/0. */
  private whereValue(v: unknown): unknown {
    if (v === undefined || v === null) return null;
    if (Array.isArray(v)) return v.map((x) => (typeof x === 'boolean' ? (x ? 1 : 0) : x instanceof Date ? x.toISOString() : x));
    if (typeof v === 'boolean') return v ? 1 : 0;
    return this.encodeValue(undefined, v);
  }

  private encodeValue(kind: ColumnKind | undefined, v: unknown): unknown {
    if (v === undefined || v === null) return null;
    switch (kind) {
      case 'json':
        return typeof v === 'string' ? v : JSON.stringify(v);
      case 'bool':
        return v ? 1 : 0;
      case 'number':
        return typeof v === 'number' ? v : Number(v);
      default:
        if (v instanceof Date) return v.toISOString();
        return typeof v === 'object' ? JSON.stringify(v) : v;
    }
  }

  private decodeRow(table: string, row: Row): Row {
    const kinds = columnKinds(this.table(table));
    for (const k in kinds) {
      const kind = kinds[k];
      const v = row[k];
      if (v === null || v === undefined) continue;
      if (kind === 'json') {
        if (typeof v === 'string') {
          try {
            row[k] = JSON.parse(v);
          } catch {
            /* keep raw text */
          }
        }
      } else if (kind === 'bool') row[k] = Boolean(v);
      else if (kind === 'number') row[k] = typeof v === 'number' ? v : Number(v);
    }
    return row;
  }

  // ── query building ─────────────────────────────────────────────────────

  private assertField(table: string, field: string): void {
    if (!tableColumns(this.table(table)).includes(field)) {
      throw new Error(`Unknown column "${field}" on table "${table}"`);
    }
  }

  buildWhere(table: string, conds: CondList, params: unknown[]): string {
    if (!conds.length) return '';
    const parts: string[] = [];
    for (const c of conds) {
      if ('or' in c) {
        if (Array.isArray(c.or)) {
          const inner: string[] = [];
          for (const sub of c.or) {
            if ('or' in sub) continue;
            const one = this.buildWhere(table, [sub], params);
            if (one) inner.push(one);
          }
          if (inner.length) parts.push(`(${inner.join(' OR ')})`);
        }
        continue;
      }
      this.assertField(table, c.field);
      const col = `"${c.field}"`;
      const op = c.op ?? 'eq';
      const v = this.whereValue(c.value);
      if (op === 'isNull') parts.push(`${col} IS NULL`);
      else if (op === 'isNotNull') parts.push(`${col} IS NOT NULL`);
      else if (op === 'in' || op === 'notIn') {
        const arr = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
        if (!arr.length) parts.push(op === 'in' ? '1=0' : '1=1');
        else {
          params.push(...arr);
          parts.push(`${col} ${op === 'in' ? 'IN' : 'NOT IN'} (${arr.map(() => '?').join(',')})`);
        }
      } else if (op === 'between') {
        if (Array.isArray(v) && v.length === 2) {
          params.push(v[0], v[1]);
          parts.push(`${col} BETWEEN ? AND ?`);
        }
      } else if (op === 'eq' && v === null) parts.push(`${col} IS NULL`);
      else if (op === 'ne' && v === null) parts.push(`${col} IS NOT NULL`);
      else {
        params.push(v);
        parts.push(`${col} ${SQL_OPS[op]} ?`);
      }
    }
    return parts.filter(Boolean).join(' AND ');
  }

  buildOrderBy(table: string, orderBy?: string[]): string {
    if (!orderBy?.length) return '';
    const cols = tableColumns(this.table(table));
    const parts: string[] = [];
    for (const o of orderBy) {
      const desc = o.startsWith('-');
      const f = desc ? o.slice(1) : o;
      if (!cols.includes(f)) throw new Error(`Unknown sort column "${f}" on table "${table}"`);
      parts.push(`"${f}" ${desc ? 'DESC NULLS LAST' : 'ASC'}`);
    }
    return ` ORDER BY ${parts.join(', ')}`;
  }

  // ── generic CRUD ───────────────────────────────────────────────────────

  private writableData(table: string, data: Record<string, unknown>): Array<[string, unknown, ColumnKind]> {
    const def = this.table(table);
    const kinds = columnKinds(def);
    const auto = tableHasAutoId(def);
    const out: Array<[string, unknown, ColumnKind]> = [];
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined) continue;
      if (k === 'created_at' || k === 'updated_at') continue;
      // an explicit numeric id is honoured (useful for seeds); null/undefined is left to AUTOINCREMENT
      if (k === 'id' && (!auto || v === null)) continue;
      if (!(k in def.columns)) continue;
      out.push([k, this.encodeValue(kinds[k], v), kinds[k]!]);
    }
    if (def.timestamps !== false) out.push(['updated_at', new Date().toISOString(), 'string']);
    return out;
  }

  private selectByPk(table: string, pk: Record<string, unknown>): Row | undefined {
    const keys = Object.keys(pk);
    const sql = `SELECT * FROM "${table}" WHERE ${keys.map((k) => `"${k}" = ?`).join(' AND ')}`;
    const row = this.prepare(sql).get(...(keys.map((k) => pk[k]) as never[])) as Row | undefined;
    return row ? this.decodeRow(table, row) : undefined;
  }

  insert<T = Row>(table: string, data: Record<string, unknown>): T {
    const fields = this.writableData(table, data);
    if (!fields.length) throw new Error(`insert("${table}"): no columns to write`);
    const sql = `INSERT INTO "${table}" (${fields.map(([k]) => `"${k}"`).join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`;
    const def = this.table(table);
    if (tableHasAutoId(def)) {
      const r = this.prepare(sql).run(...(fields.map(([, v]) => v) as never[]));
      return this.selectByPk(table, { id: r.lastInsertRowid }) as T;
    }
    const pkDef = def.primaryKey!;
    const pkCols = Array.isArray(pkDef) ? pkDef : [pkDef];
    const map = new Map(fields.map(([k, v]) => [k, v]));
    this.prepare(sql).run(...(fields.map(([, v]) => v) as never[]));
    const pk: Record<string, unknown> = {};
    for (const c of pkCols) pk[c] = map.get(c);
    return this.selectByPk(table, pk) as T;
  }

  /** Insert many rows in one statement per chunk. Returns the number of rows written. */
  insertMany(table: string, rows: Array<Record<string, unknown>>): number {
    if (!rows.length) return 0;
    let n = 0;
    const chunkSize = 100;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize).map((r) => this.writableData(table, r));
      const first = chunk[0]!;
      const cols = first.map(([k]) => k);
      const sameShape = chunk.every((c) => c.length === cols.length && c.every(([k], idx) => k === cols[idx]));
      if (!sameShape) {
        for (const r of rows.slice(i, i + chunkSize)) this.insert(table, r);
        n += chunk.length;
        continue;
      }
      const sql = `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES ${chunk.map(() => `(${cols.map(() => '?').join(', ')})`).join(', ')}`;
      const params = chunk.flatMap((c) => c.map(([, v]) => v));
      n += Number(this.prepare(sql).run(...(params as never[])).changes);
    }
    return n;
  }

  update<T = Row>(table: string, id: number | string, data: Record<string, unknown>): T {
    const fields = this.writableData(table, data);
    if (fields.length) {
      const sql = `UPDATE "${table}" SET ${fields.map(([k]) => `"${k}" = ?`).join(', ')} WHERE "id" = ?`;
      this.prepare(sql).run(...([...fields.map(([, v]) => v), id] as never[]));
    }
    const row = this.selectByPk(table, { id });
    if (!row) throw new Error(`update("${table}", ${id}): row not found`);
    return row as T;
  }

  updateWhere(table: string, data: Record<string, unknown>, where?: ListQuery['where']): number {
    const fields = this.writableData(table, data);
    if (!fields.length) return 0;
    const params: unknown[] = [];
    const whereSql = this.buildWhere(table, toConds(where), params);
    const sql = `UPDATE "${table}" SET ${fields.map(([k]) => `"${k}" = ?`).join(', ')}${whereSql ? ` WHERE ${whereSql}` : ''}`;
    return Number(this.prepare(sql).run(...([...fields.map(([, v]) => v), ...params] as never[])).changes);
  }

  delete(table: string, id: number | string): number {
    return Number(this.prepare(`DELETE FROM "${table}" WHERE "id" = ?`).run(id as never).changes);
  }

  deleteWhere(table: string, where?: ListQuery['where']): number {
    const params: unknown[] = [];
    const whereSql = this.buildWhere(table, toConds(where), params);
    return Number(this.prepare(`DELETE FROM "${table}"${whereSql ? ` WHERE ${whereSql}` : ''}`).run(...(params as never[])).changes);
  }

  // ── queries ────────────────────────────────────────────────────────────

  find<T = Row>(table: string, q: ListQuery = {}): T[] {
    const params: unknown[] = [];
    const whereSql = this.buildWhere(table, toConds(q.where), params);
    const orderSql = this.buildOrderBy(table, q.orderBy);
    const limitSql = q.limit !== undefined ? ` LIMIT ${Math.max(0, Math.floor(q.limit))}` : '';
    const offsetSql = q.offset ? ` OFFSET ${Math.max(0, Math.floor(q.offset))}` : '';
    const rows = this.prepare(`SELECT * FROM "${table}"${whereSql ? ` WHERE ${whereSql}` : ''}${orderSql}${limitSql}${offsetSql}`).all(...(params as never[])) as Row[];
    return rows.map((r) => this.decodeRow(table, r)) as T[];
  }

  findOne<T = Row>(table: string, where?: ListQuery['where']): T | undefined {
    return this.find<T>(table, { where, limit: 1 })[0];
  }

  findById<T = Row>(table: string, id: number | string): T | undefined {
    const row = this.selectByPk(table, { id });
    return row ? (this.decodeRow(table, row) as T) : undefined;
  }

  count(table: string, where?: ListQuery['where']): number {
    const params: unknown[] = [];
    const whereSql = this.buildWhere(table, toConds(where), params);
    const row = this.prepare(`SELECT COUNT(*) AS n FROM "${table}"${whereSql ? ` WHERE ${whereSql}` : ''}`).get(...(params as never[])) as { n: number };
    return Number(row.n);
  }

  paginate<T = Row>(table: string, page: number, pageSize: number, q: ListQuery = {}): Page<T> {
    const p = Math.max(1, page);
    const size = Math.min(500, Math.max(1, pageSize));
    return {
      items: this.find<T>(table, { ...q, limit: size, offset: (p - 1) * size }),
      total: this.count(table, q.where),
      page: p,
      pageSize: size,
    };
  }

  /** Aggregate helper: `db.total('orders', 'SUM(total)', { store_id: 1 })`. */
  scalar<T = number>(table: string, expr: string, where?: ListQuery['where']): T {
    const params: unknown[] = [];
    const whereSql = this.buildWhere(table, toConds(where), params);
    const row = this.prepare(`SELECT ${expr} AS v FROM "${table}"${whereSql ? ` WHERE ${whereSql}` : ''}`).get(...(params as never[])) as { v: T } | undefined;
    return (row ? row.v : undefined) as T;
  }
}

export function openDatabase(path: string): DatabaseSync {
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA journal_mode = WAL');
  raw.exec('PRAGMA foreign_keys = ON');
  raw.exec('PRAGMA busy_timeout = 5000');
  raw.exec('PRAGMA synchronous = NORMAL');
  return raw;
}
