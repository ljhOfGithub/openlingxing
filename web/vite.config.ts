import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(webRoot, '..');

export function simulationAdapters(): Plugin {
  const adapters: Record<string,string> = {'node:sqlite':'sqlite.ts','node:crypto':'crypto.ts','node:fs':'filesystem.ts'};
  return {name:'openlingxing-simulation-adapters',enforce:'pre',resolveId(source,importer) {
    if (adapters[source]) return path.join(webRoot,'src/demo',adapters[source]!);
    if (source === 'node:path') return path.join(root,'node_modules/path-browserify/index.js');
    if (importer && source.endsWith('/auth.ts') && path.resolve(path.dirname(importer),source) === path.join(root,'server/src/lib/auth.ts')) return path.join(webRoot,'src/demo/auth.ts');
    if (importer && source.endsWith('/config.ts') && path.resolve(path.dirname(importer),source) === path.join(root,'server/src/lib/config.ts')) return path.join(webRoot,'src/demo/config.ts');
    if (importer && source.endsWith('/loader.ts') && path.resolve(path.dirname(importer),source) === path.join(root,'server/src/core/loader.ts')) return path.join(webRoot,'src/demo/loader.ts');
  }};
}
export default defineConfig(({mode}) => ({
  base:mode === 'pages' ? '/openlingxing/' : '/',
  root: webRoot,
  publicDir: path.join(webRoot, 'public'),
  plugins: [react(),{name:'simulation-build-mode',enforce:'pre',resolveId(source,importer){
    if(mode!=='pages'&&importer&&path.resolve(path.dirname(importer),source)===path.join(webRoot,'src/demo/client.ts'))return path.join(webRoot,'src/demo/disabled.ts');
  }},...(mode === 'pages' ? [simulationAdapters()] : [])],
  worker: {format:'es',plugins:()=>mode === 'pages' ? [simulationAdapters()] : []},
  resolve: {
    alias: {
      '@shared': path.join(root, 'shared'),
      '@': path.join(webRoot, 'src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8787', changeOrigin: false },
    },
  },
  build: {
    outDir: path.join(webRoot, mode === 'pages' ? 'dist-pages' : 'dist'),
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('echarts') || id.includes('zrender')) return 'charts';
          if (id.includes('antd') || id.includes('@ant-design') || id.includes('/rc-') || id.includes('@rc-component')) return 'antd';
          if (id.includes('/react') || id.includes('scheduler')) return 'react';
          return undefined;
        },
      },
    },
  },
}));
