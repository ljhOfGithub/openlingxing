import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';

let SQL: SqlJsStatic;
let initialBytes: Uint8Array | undefined;
let active: Database;

export async function initializeSqlite(bytes: Uint8Array, wasmUrl: string) {
  SQL = await initSqlJs({ locateFile: () => wasmUrl });
  initialBytes = bytes;
}
export function databaseBytes(): Uint8Array { return active.export(); }
export class StatementSync {
  private readonly db: Database;
  private readonly sql:string;
  constructor(db: Database,sql: string) {this.db=db;this.sql=sql;}
  all(...params: any[]): Record<string, any>[] {
    const statement = this.db.prepare(this.sql);
    try {
      statement.bind(params);
      const rows: Record<string, any>[] = [];
      while (statement.step()) rows.push(statement.getAsObject());
      return rows;
    } finally { statement.free(); }
  }
  get(...params: any[]): Record<string, any> | undefined { return this.all(...params)[0]; }
  run(...params: any[]) {
    this.db.run(this.sql, params);
    const changes = this.db.getRowsModified();
    const result = this.db.exec('SELECT last_insert_rowid() AS id');
    return { changes, lastInsertRowid: Number(result[0]?.values[0]?.[0] ?? 0) };
  }
}
export class DatabaseSync {
  private readonly db: Database;
  constructor(_filename: string) {
    if (!SQL) throw new Error('模拟数据库尚未初始化');
    this.db = new SQL.Database(initialBytes);
    active = this.db;
  }
  prepare(sql: string): StatementSync { return new StatementSync(this.db, sql); }
  exec(sql: string) { this.db.exec(sql); }
  close() { this.db.close(); }
}
