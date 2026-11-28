import { readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import type { Hono } from 'hono';
import type { TableDef } from '../db/schema.ts';
import type { SeedDef } from '../db/seed.ts';
import type { JobDef } from '../core/jobs.ts';
import type { AppEnv } from '../lib/http.ts';

export const MODULES_DIR = path.resolve(fileURLToPath(new URL('../modules', import.meta.url)));

export interface ModuleDef {
  name: string;
  dir: string;
  /** URL prefix, default `/api/<name>` */
  mount: string;
  label: string;
  description: string;
  tables: TableDef[];
  routes: Hono<AppEnv> | null;
  seed: SeedDef | null;
  jobs: JobDef[];
  publicPaths: string[];
}

/**
 * Discover modules under `server/src/modules/<name>/` and import their optional parts:
 *   schema.ts  → `export const tables: TableDef[]`
 *   routes.ts  → `export default new Hono()…`, optional `export const mount`, `export const publicPaths`
 *   seed.ts    → `export default { order, run, ensure? }`
 *   jobs.ts    → `export const jobs: JobDef[]`
 */
export async function loadModules(only?: string[]): Promise<ModuleDef[]> {
  if (!existsSync(MODULES_DIR)) return [];
  const names = readdirSync(MODULES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
    .map((d) => d.name)
    .filter((n) => !only || only.includes(n))
    .sort();

  const out: ModuleDef[] = [];
  for (const name of names) {
    const dir = path.join(MODULES_DIR, name);
    const imp = async <T>(file: string): Promise<T | null> => {
      const full = path.join(dir, file);
      if (!existsSync(full)) return null;
      return (await import(pathToFileURL(full).href)) as T;
    };
    const schemaMod = await imp<{ tables?: TableDef[] }>('schema.ts');
    const routesMod = await imp<{ default?: Hono<AppEnv>; mount?: string; publicPaths?: string[]; label?: string; description?: string }>('routes.ts');
    const seedMod = await imp<{ default?: SeedDef }>('seed.ts');
    const jobsMod = await imp<{ jobs?: JobDef[] }>('jobs.ts');
    if (!schemaMod?.tables?.length && !routesMod?.default) continue;
    out.push({
      name,
      dir,
      mount: routesMod?.mount ?? `/api/${name}`,
      label: routesMod?.label ?? name,
      description: routesMod?.description ?? '',
      tables: schemaMod?.tables ?? [],
      routes: routesMod?.default ?? null,
      seed: seedMod?.default ?? null,
      jobs: jobsMod?.jobs ?? [],
      publicPaths: routesMod?.publicPaths ?? [],
    });
  }
  return out;
}
