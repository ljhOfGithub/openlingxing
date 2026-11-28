import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** project root (…/openlingxing) */
export const ROOT = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));
export const IS_TEST = !!process.env.VITEST || !!process.env.OLX_TEST;

if (!IS_TEST) {
  try {
    process.loadEnvFile(path.join(ROOT, '.env'));
  } catch {
    /* no .env – environment variables only */
  }
}

function env(name: string, fallback: string): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

export const config = {
  port: Number(env('PORT', '8787')),
  dbPath: path.resolve(ROOT, env('OLX_DB_PATH', 'data/openlingxing.sqlite')),
  secret: env('OLX_SECRET', 'dev-only-secret-change-me'),
  adminUsername: env('OLX_ADMIN_USERNAME', 'admin'),
  adminPassword: env('OLX_ADMIN_PASSWORD', 'admin123'),
  seedDemo: env('OLX_SEED_DEMO', 'true') !== 'false',
  webDist: path.join(ROOT, 'web/dist'),
  webDistExists: existsSync(path.join(ROOT, 'web/dist/index.html')),
  ai: {
    apiKey: env('OLX_AI_API_KEY', ''),
    baseUrl: env('OLX_AI_BASE_URL', 'https://api.openai.com/v1'),
    model: env('OLX_AI_MODEL', 'gpt-4o-mini'),
  },
  app: {
    name: 'openlingxing',
    version: '0.1.0',
  },
};

export type Config = typeof config;
