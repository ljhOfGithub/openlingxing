import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve:{alias:{'@shared':path.resolve('shared')}},
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    exclude:['tests/browser-runtime.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 120_000,
    pool: 'forks',
  },
});
