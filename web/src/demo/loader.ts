import type { ModuleDef } from '../../../server/src/core/loader.ts';
const schemas = import.meta.glob('../../../server/src/modules/*/schema.ts', { eager: true }) as Record<string, any>;
const routes = import.meta.glob('../../../server/src/modules/*/routes.ts', { eager: true }) as Record<string, any>;
const jobs = import.meta.glob('../../../server/src/modules/*/jobs.ts', { eager: true }) as Record<string, any>;
export async function loadModules(only?: string[]): Promise<ModuleDef[]> {
  return Object.keys(schemas).sort().map((file) => {
    const name = file.split('/').at(-2)!;
    const route = routes[file.replace('/schema.ts', '/routes.ts')];
    return { name, dir: name, mount: route?.mount ?? `/api/${name}`, label: route?.label ?? name,
      description: '', tables: schemas[file].tables ?? [], routes: route?.default ?? null,
      seed: null, jobs: jobs[file.replace('/schema.ts', '/jobs.ts')]?.jobs ?? [], publicPaths: route?.publicPaths ?? [] };
  }).filter((m) => !only || only.includes(m.name));
}
