import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { config, ROOT } from './lib/config.ts';
import { existsSync } from 'node:fs';
import path from 'node:path';

const handle = await createApp();
handle.startJobs();

serve({ fetch: handle.app.fetch, port: config.port, hostname: '::' }, (info) => {
  const hasWeb = existsSync(path.join(ROOT, 'web/dist/index.html'));
  console.log('');
  console.log(`  openlingxing ${config.app.version}`);
  console.log(`  API     http://localhost:${info.port}/api/health`);
  console.log(hasWeb ? `  Web     http://localhost:${info.port}/` : `  Web     run "npm run dev" (Vite on :5173) or "npm run build"`);
  console.log(`  DB      ${config.dbPath}`);
  console.log('');
});

const shutdown = () => {
  console.log('\n shutting down…');
  handle.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
