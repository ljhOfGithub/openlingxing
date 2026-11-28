import { Hono } from 'hono';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { Db, openDatabase } from './db/db.ts';
import { runEnsure, runSeed } from './db/seed.ts';
import { coreTables } from './core/schema.ts';
import { loadModules, type ModuleDef } from './core/loader.ts';
import { createAuditMiddleware, createAuthMiddleware } from './core/middleware.ts';
import { core } from './core/routes.ts';
import { ensureBaseData } from './core/baseData.ts';
import { scheduler } from './core/jobs.ts';
import { HttpError, type AppEnv } from './lib/http.ts';
import { config } from './lib/config.ts';

export interface CreateAppOptions {
  dbPath?: string;
  /** restrict to these module directory names (tests) */
  modules?: string[];
  /** run the demo seed when the database is brand new (default: config.seedDemo) */
  seedDemo?: boolean;
  skipBaseData?: boolean;
}

export interface AppHandle {
  app: Hono<AppEnv>;
  db: Db;
  modules: ModuleDef[];
  startJobs(): void;
  close(): void;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

export async function createApp(opts: CreateAppOptions = {}): Promise<AppHandle> {
  const dbPath = opts.dbPath ?? config.dbPath;
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Db(openDatabase(dbPath));
  const modules = await loadModules(opts.modules);
  db.register(coreTables);
  for (const m of modules) db.register(m.tables);
  db.migrate();

  const fresh = db.count('users') === 0;
  if (!opts.skipBaseData) {
    ensureBaseData(db);
    runEnsure(db, modules.map((m) => m.seed).filter((s): s is NonNullable<typeof s> => !!s));
    const seedDemo = opts.seedDemo ?? config.seedDemo;
    if (fresh && seedDemo) {
      const result = runSeed(db, modules.map((m) => m.seed).filter((s): s is NonNullable<typeof s> => !!s));
      console.log(`[seed] demo data created in ${result.ms}ms\n  ${result.ran.join('\n  ')}`);
    }
  }
  scheduler.register(modules.flatMap((m) => m.jobs));

  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    await next();
  });
  app.use('/api/*', createAuthMiddleware({ db, publicPaths: modules.flatMap((m) => m.publicPaths) }));
  app.use('/api/*', createAuditMiddleware(db));

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json({ ok: false, error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } }, err.status as 200);
    }
    const message = err instanceof Error ? err.message : String(err);
    if (/UNIQUE constraint failed/.test(message)) {
      const field = message.split(': ')[1] ?? '';
      return c.json({ ok: false, error: { code: 'CONFLICT', message: `数据重复：${field.replace(`${field.split('.')[0]}.`, '')} 已存在` } }, 409);
    }
    if (/FOREIGN KEY constraint failed/.test(message)) {
      return c.json({ ok: false, error: { code: 'FK_VIOLATION', message: '关联数据不存在或仍被引用' } }, 400);
    }
    console.error('[error]', c.req.method, c.req.path, err);
    return c.json({ ok: false, error: { code: 'INTERNAL', message: config.app.version && process.env.NODE_ENV === 'production' ? '服务器内部错误' : message } }, 500);
  });

  app.route('/api', core);
  for (const m of modules) {
    if (m.routes) app.route(m.mount, m.routes);
  }

  // Static SPA (production build) – API 404s stay JSON.
  const dist = config.webDist;
  if (existsSync(path.join(dist, 'index.html'))) {
    const send = (file: string) =>
      new Response(readFileSync(file) as never, { headers: { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600' } });
    app.get('*', async (c, next) => {
      const p = decodeURIComponent(c.req.path);
      if (p.startsWith('/api/')) return next();
      let file = path.join(dist, p);
      if (!file.startsWith(dist)) return next();
      if (existsSync(file) && statSync(file).isFile()) return send(file);
      return send(path.join(dist, 'index.html'));
    });
  }

  app.notFound((c) => {
    if (c.req.path.startsWith('/api/')) return c.json({ ok: false, error: { code: 'NOT_FOUND', message: `接口不存在：${c.req.method} ${c.req.path}` } }, 404);
    return c.text('Not found. Run `npm run build` to generate the web app, or use `npm run dev`.', 404);
  });

  return {
    app,
    db,
    modules,
    startJobs() {
      scheduler.start(db);
    },
    close() {
      scheduler.stop();
      db.raw.close();
    },
  };
}
