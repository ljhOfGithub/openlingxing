import { defineConfig } from 'vitest/config';
import { simulationAdapters } from './web/vite.config.ts';
import path from 'node:path';
export default defineConfig({
  plugins:[simulationAdapters()],
  resolve:{alias:[{find:'node:sqlite',replacement:path.resolve('web/src/demo/sqlite.ts')},{find:'node:crypto',replacement:path.resolve('web/src/demo/crypto.ts')},{find:'node:fs',replacement:path.resolve('web/src/demo/filesystem.ts')},{find:/.*\/server\/src\/core\/loader\.ts$/,replacement:path.resolve('web/src/demo/loader.ts')}]},
  test:{include:['tests/browser-runtime.test.ts'],environment:'node',testTimeout:60000,hookTimeout:120000,pool:'forks'},
});
