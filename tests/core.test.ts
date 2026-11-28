import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (res: Response): Promise<any> => res.json();
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Db, openDatabase } from '../server/src/db/db.ts';
import { defineTable } from '../server/src/db/schema.ts';
import { createApp, type AppHandle } from '../server/src/app.ts';
import { toXlsx, parseXlsx } from '../server/src/lib/xlsx.ts';
import { parseCsv, toCsv, eachDay, addDays, percentChange } from '../shared/utils.ts';
import { permissionMatches, hasAnyPermission } from '../shared/permissions.ts';
import { estimateFbaFeeUsd, unitEconomics, sizeTier, estimateReferralFee } from '../shared/fees.ts';
import { Rng } from '../server/src/db/random.ts';
import { nextNo } from '../server/src/db/seed.ts';

const widget = defineTable({
  name: 'widgets',
  columns: {
    name: 'TEXT NOT NULL',
    qty: 'INTEGER NOT NULL DEFAULT 0',
    price: 'REAL',
    active: 'BOOLEAN NOT NULL DEFAULT 1',
    meta: 'JSON',
    tags: 'JSON',
  },
  indexes: ['name', 'qty, active'],
});

const daily = defineTable({
  name: 'widget_daily',
  primaryKey: ['widget_id', 'day'],
  timestamps: false,
  columns: { widget_id: 'INTEGER NOT NULL', day: 'TEXT NOT NULL', sold: 'INTEGER NOT NULL DEFAULT 0' },
});

function tempDb(): { db: Db; dir: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'olx-test-'));
  const db = new Db(openDatabase(path.join(dir, 't.sqlite')));
  db.register([widget, daily]);
  db.migrate();
  return { db, dir };
}

describe('Db – schema + generic DAO', () => {
  const { db, dir } = tempDb();
  afterAll(() => {
    db.raw.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates tables with defaults and auto id', () => {
    const row = db.insert<{ id: number; name: string; qty: number; active: boolean; created_at: string }>('widgets', { name: 'a' });
    expect(row.id).toBe(1);
    expect(row.qty).toBe(0);
    expect(row.active).toBe(true);
    expect(typeof row.created_at).toBe('string');
  });

  it('encodes/decodes JSON and boolean columns', () => {
    const row = db.insert<{ id: number; meta: { color: string }; tags: string[]; active: boolean }>('widgets', { name: 'b', meta: { color: 'red' }, tags: ['x', 'y'], active: false });
    expect(row.meta).toEqual({ color: 'red' });
    expect(row.tags).toEqual(['x', 'y']);
    expect(row.active).toBe(false);
    const raw = db.get<{ meta: string; active: number }>('SELECT meta, active FROM widgets WHERE id = ?', row.id)!;
    expect(raw.meta).toBe('{"color":"red"}');
    expect(raw.active).toBe(0);
  });

  it('filters with operators, OR groups, sorting and pagination', () => {
    db.insertMany('widgets', [
      { name: 'c', qty: 5, price: 10 },
      { name: 'd', qty: 15, price: 20 },
      { name: 'e', qty: 25, price: 30 },
    ]);
    expect(db.count('widgets')).toBe(5);
    const over = db.find<{ name: string }>('widgets', { where: [{ field: 'qty', op: 'gte', value: 15 }], orderBy: ['-qty'] });
    expect(over.map((r) => r.name)).toEqual(['e', 'd']);
    const or = db.find<{ name: string }>('widgets', { where: [{ or: [{ field: 'name', value: 'a' }, { field: 'name', value: 'd' }] }], orderBy: ['name'] });
    expect(or.map((r) => r.name)).toEqual(['a', 'd']);
    const like = db.find<{ name: string }>('widgets', { where: [{ field: 'name', op: 'like', value: '%e%' }] });
    expect(like.map((r) => r.name)).toEqual(['e']);
    const page = db.paginate<{ name: string }>('widgets', 2, 2, { orderBy: ['id'] });
    expect(page.total).toBe(5);
    expect(page.items.map((r) => r.name)).toEqual(['c', 'd']);
    const inRange = db.find<{ name: string }>('widgets', { where: [{ field: 'qty', op: 'between', value: [5, 15] }] });
    expect(inRange.map((r) => r.name)).toEqual(['c', 'd']);
    expect(db.find('widgets', { where: [{ field: 'qty', op: 'in', value: [] }] })).toHaveLength(0);
  });

  it('updates, deletes and rejects unknown columns', () => {
    const updated = db.update<{ qty: number; name: string }>('widgets', 3, { qty: 99, bogus: 'ignored' });
    expect(updated.qty).toBe(99);
    expect((updated as Record<string, unknown>).bogus).toBeUndefined();
    expect(db.updateWhere('widgets', { active: false }, { qty: 99 })).toBe(1);
    expect(db.delete('widgets', 3)).toBe(1);
    expect(db.delete('widgets', 3)).toBe(0);
    expect(() => db.find('widgets', { where: [{ field: 'nope', value: 1 }] })).toThrow(/Unknown column/);
    expect(() => db.find('widgets', { orderBy: ['nope'] })).toThrow(/Unknown sort column/);
  });

  it('rolls back transactions on error and supports nesting', () => {
    const before = db.count('widgets');
    expect(() =>
      db.tx(() => {
        db.insert('widgets', { name: 'x1' });
        db.tx(() => db.insert('widgets', { name: 'x2' }));
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(db.count('widgets')).toBe(before);
    db.tx(() => {
      db.insert('widgets', { name: 'y1' });
      try {
        db.tx(() => {
          db.insert('widgets', { name: 'y2' });
          throw new Error('inner');
        });
      } catch {
        /* savepoint rolled back */
      }
    });
    expect(db.findOne('widgets', { name: 'y1' })).toBeTruthy();
    expect(db.findOne('widgets', { name: 'y2' })).toBeUndefined();
  });

  it('supports composite primary keys', () => {
    db.insert('widget_daily', { widget_id: 1, day: '2026-01-01', sold: 3 });
    db.insert('widget_daily', { widget_id: 1, day: '2026-01-02', sold: 4 });
    expect(() => db.insert('widget_daily', { widget_id: 1, day: '2026-01-01', sold: 5 })).toThrow(/UNIQUE/);
    expect(db.scalar<number>('widget_daily', 'SUM(sold)', { widget_id: 1 })).toBe(7);
  });

  it('adds missing columns to existing tables (auto migration)', () => {
    db.raw.exec('ALTER TABLE widgets DROP COLUMN price');
    const colsBefore = (db.raw.prepare('PRAGMA table_info(widgets)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(colsBefore).not.toContain('price');
    db.migrate();
    const colsAfter = (db.raw.prepare('PRAGMA table_info(widgets)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(colsAfter).toContain('price');
    const row = db.insert<{ price: unknown }>('widgets', { name: 'migrated', price: 1.5 });
    expect(row.price).toBe(1.5);
  });
});

describe('sequences / rng', () => {
  const { db, dir } = tempDb();
  db.register([defineTable({ name: 'sequences', primaryKey: 'key', timestamps: false, columns: { key: 'TEXT NOT NULL', value: 'INTEGER NOT NULL DEFAULT 0' } })]);
  db.migrate();
  afterAll(() => {
    db.raw.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('allocates monotonic document numbers per series', () => {
    expect(nextNo(db, 'po', 'PO')).toBe('PO000001');
    expect(nextNo(db, 'po', 'PO')).toBe('PO000002');
    expect(nextNo(db, 'ship', 'FBA', 4, '26')).toBe('FBA260001');
  });

  it('is deterministic for a fixed seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    expect([a.int(1, 100), a.float(0, 1), a.pick(['x', 'y', 'z'])]).toEqual([b.int(1, 100), b.float(0, 1), b.pick(['x', 'y', 'z'])]);
  });
});

describe('xlsx / csv', () => {
  it('round-trips strings, numbers and unicode through xlsx', () => {
    const sheet = [['名称', '数量', '价格'], ['无线耳机 "Pro"', 3, 29.9], ['数据线,1米', 10, 4.5], [null, undefined, 0]];
    const parsed = parseXlsx(toXlsx(sheet));
    expect(parsed[1]).toEqual(['无线耳机 "Pro"', 3, 29.9]);
    expect(parsed[2]).toEqual(['数据线,1米', 10, 4.5]);
    expect(parsed[0]).toEqual(['名称', '数量', '价格']);
  });

  it('parses CSV with quotes, commas and newlines', () => {
    const text = 'a,b,c\r\n"x, y","line1\nline2","he said ""hi"""\r\n1,2,3\r\n';
    const rows = parseCsv(text);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual(['x, y', 'line1\nline2', 'he said "hi"']);
    expect(toCsv([{ a: 'x,y', b: 1 }, { a: 'q"q', b: null }])).toBe('a,b\r\n"x,y",1\r\n"q""q",');
  });

  it('date helpers', () => {
    expect(eachDay('2026-02-27', '2026-03-01')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01']);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(percentChange(110, 100)).toBeCloseTo(0.1);
    expect(percentChange(1, 0)).toBeNull();
  });
});

describe('fees', () => {
  it('size tiers and FBA fees are monotonic in weight', () => {
    const small = { weightGrams: 100, lengthCm: 15, widthCm: 10, heightCm: 1.5 };
    const large = { weightGrams: 12000, lengthCm: 60, widthCm: 40, heightCm: 40 };
    expect(sizeTier(small)).toBe('small_standard');
    expect(sizeTier(large)).toBe('large_bulky');
    expect(estimateFbaFeeUsd(large, 30)).toBeGreaterThan(estimateFbaFeeUsd(small, 30));
  });

  it('commission has a minimum and category rates', () => {
    expect(estimateReferralFee(1)).toBe(0.3);
    expect(estimateReferralFee(100, 'electronics')).toBe(8);
    expect(estimateReferralFee(100, 'unknown-category')).toBe(15);
  });

  it('unit economics add up', () => {
    const e = unitEconomics({ price: 29.99, marketplace: 'US', categoryKey: 'home', dims: { weightGrams: 300, lengthCm: 20, widthCm: 12, heightCm: 6 }, landedCostCny: 35, adRate: 0.15, storageMonths: 2, refundRate: 0.03, otherCostRate: 0.02 });
    const costs = e.referralFee + e.fbaFee + e.storageFee + e.adFee + e.refundLoss + e.otherFee + e.landedCost;
    expect(e.netSales - costs).toBeCloseTo(e.profit, 5);
    expect(e.margin).toBeCloseTo(e.profit / e.netSales, 4);
    expect(e.currency).toBe('USD');
  });
});

describe('permissions', () => {
  it('matches wildcards', () => {
    expect(permissionMatches(['*'], 'supply:purchase_order:write')).toBe(true);
    expect(permissionMatches(['supply:*'], 'supply:purchase_order:write')).toBe(true);
    expect(permissionMatches(['supply:purchase_order:read'], 'supply:purchase_order:write')).toBe(false);
    expect(permissionMatches(['supply:purchase_order:*'], 'supply:purchase_order:approve')).toBe(true);
    expect(permissionMatches([], 'x:y:z')).toBe(false);
    expect(hasAnyPermission(['ads:rule:read'], 'ads:rule')).toBe(true);
    expect(hasAnyPermission(['ads:rule:read'], 'ads:budget')).toBe(false);
  });
});

describe('HTTP app (no modules)', () => {
  let handle: AppHandle;
  let dir: string;
  const base = 'http://localhost';
  const cookie: string[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'olx-app-'));
    handle = await createApp({ dbPath: path.join(dir, 'app.sqlite'), modules: [], seedDemo: false });
  });
  afterAll(() => {
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const req = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
    handle.app.request(url, { method, headers: { 'Content-Type': 'application/json', ...(cookie[0] ? { Cookie: cookie[0] } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }, base);

  it('exposes health and meta without auth', async () => {
    const health = await handle.app.request('/api/health');
    expect((await json(health)).ok).toBe(true);
    const meta = await json(await handle.app.request('/api/meta'));
    expect(meta.data.marketplaces.length).toBeGreaterThan(20);
    expect(meta.data.platforms.length).toBeGreaterThanOrEqual(40);
    expect(meta.data.ai.mode).toBe('demo');
  });

  it('rejects protected routes without a session', async () => {
    const res = await handle.app.request('/api/auth/me');
    expect(res.status).toBe(401);
    expect((await json(res)).error.code).toBe('UNAUTHORIZED');
  });

  it('rejects wrong passwords', async () => {
    const res = await req('POST', '/api/auth/login', { username: 'admin', password: 'wrong' });
    expect(res.status).toBe(401);
  });

  it('logs in, sets a cookie and returns the admin profile', async () => {
    const res = await req('POST', '/api/auth/login', { username: 'admin', password: 'admin123' });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/HttpOnly/);
    cookie[0] = setCookie.split(';')[0]!;
    const me = await json(await req('GET', '/api/auth/me'));
    expect(me.data.username).toBe('admin');
    expect(me.data.permissions).toEqual(['*']);
    expect(me.data.is_admin).toBe(true);
  });

  it('blocks cross-origin state changes (CSRF)', async () => {
    const res = await req('POST', '/api/notifications/read', { all: true }, { Origin: 'https://evil.example' });
    expect(res.status).toBe(403);
  });

  it('validates bodies and reports validation errors', async () => {
    const res = await req('POST', '/api/auth/login', { username: 'admin' });
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error.code).toBe('BAD_REQUEST');
    expect(body.error.details[0].path).toBe('password');
  });

  it('serves settings and exchange rates', async () => {
    const settings = await json(await req('GET', '/api/settings'));
    expect(settings.data.finance.costMethod).toBe('moving_avg');
    const rates = await json(await req('GET', '/api/exchange-rates'));
    expect(rates.data.find((r: { currency: string }) => r.currency === 'USD').rate).toBeGreaterThan(1);
  });

  it('records audit logs for mutations', async () => {
    await req('PUT', '/api/auth/password', { oldPassword: 'admin123', newPassword: 'admin123' });
    const logs = await json(await req('GET', '/api/audit-logs'));
    expect(logs.data.items.some((l: { path: string }) => l.path === '/api/auth/password')).toBe(true);
    expect(logs.data.items.every((l: { detail: { newPassword?: string } }) => l.detail?.newPassword !== 'admin123')).toBe(true);
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const res = await req('GET', '/api/does-not-exist');
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe('NOT_FOUND');
  });
});
