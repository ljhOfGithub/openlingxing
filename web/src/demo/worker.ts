import { Buffer } from 'buffer';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { initializeSqlite, databaseBytes } from './sqlite.ts';
import { exportFiles, restoreFiles } from './filesystem.ts';
import { readSimulation, saveSimulation } from './storage.ts';
import { createApp } from '../../../server/src/app.ts';
import { scheduler } from '../../../server/src/core/jobs.ts';
import {getBrowserCookie,restoreBrowserCookie} from './auth.ts';
import {adaptFileResponse} from './files.ts';

(globalThis as any).Buffer = Buffer;
const scope = globalThis as unknown as {location:Location;postMessage:(message:unknown)=>void;onmessage:((event:MessageEvent)=>void)|null};
const nativeFetch = fetch.bind(globalThis);
// 模拟沙箱不连接邮件、支付、模型、Webhook 或其他外部服务。
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), scope.location.href);
  if (url.origin !== scope.location.origin) throw new Error('公开模拟版不连接外部服务');
  return nativeFetch(input, init);
};
let cookie = '';
let app: Awaited<ReturnType<typeof createApp>>;
let seedDate = '';
let persistenceError = '';
async function initialize() {
  let saved;
  try { saved = await readSimulation(); } catch { persistenceError = '当前浏览器不允许保存数据，关闭页面后本次修改会丢失。'; }
  const metadata = await (await nativeFetch(new URL('demo/metadata.json', import.meta.env.BASE_URL.startsWith('/') ? scope.location.origin + import.meta.env.BASE_URL : scope.location.href))).json();
  seedDate = metadata.today;
  const seedUrl = new URL('demo/seed.sqlite', scope.location.origin + import.meta.env.BASE_URL);
  const bytes = saved?.database ?? new Uint8Array(await (await nativeFetch(seedUrl)).arrayBuffer());
  await initializeSqlite(bytes, wasmUrl);
  if (saved) { cookie = saved.cookie; restoreBrowserCookie(cookie); restoreFiles(saved.files); }
  app = await createApp({ dbPath: 'browser.sqlite', seedDemo: false });
  scheduler.syncRegistry(app.db);
  if (!saved) {
    const response = await app.app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
    if (!response.ok) { const error=await response.json(); throw new Error(`模拟账户初始化失败（${response.status}）：${error.error?.message ?? '未知错误'}`); }
    cookie = getBrowserCookie();
  }
}
const ready = initialize();
let queue = Promise.resolve();
scope.onmessage = (event) => {
  queue = queue.then(async () => {
    const { id, path, method, headers: inputHeaders, body, reset } = event.data;
    try {
      await ready;
      if (reset) {
        await saveSimulation({ database: new Uint8Array(await (await nativeFetch(new URL('demo/seed.sqlite', scope.location.origin + import.meta.env.BASE_URL))).arrayBuffer()), files: [], cookie: '' });
        scope.postMessage({ id, status: 200, headers: [], body: new ArrayBuffer(0) }); return;
      }
      if (path === '/api/demo/status') {
        scope.postMessage({ id, status: 200, headers: [['Content-Type','application/json']], body: new TextEncoder().encode(JSON.stringify({ok:true,data:{seedDate,persistenceError}})).buffer }); return;
      }
      const headers = new Headers(inputHeaders);
      // 浏览器 Request 会过滤 Cookie；使用服务端同样支持的会话 Bearer 传输。
      if (cookie) headers.set('Authorization', `Bearer ${cookie.slice(cookie.indexOf('=') + 1)}`);
      let response = await app.app.request(path, { method, headers, ...(body?.byteLength ? { body } : {}) });
      response=await adaptFileResponse(method,path,response,url=>app.app.request(url,{headers}));
      cookie=getBrowserCookie();
      if (!['GET','HEAD'].includes(method)) {
        try { await saveSimulation({ database: databaseBytes(), files: exportFiles(), cookie }); }
        catch { persistenceError = '保存失败：当前修改仍在本页有效，刷新前请导出重要的模拟记录。'; }
      }
      scope.postMessage({ id, status: response.status, headers: [...response.headers.entries()], body: await response.arrayBuffer() });
    } catch (error) {
      scope.postMessage({ id, status: 500, headers: [['Content-Type','application/json']], body: new TextEncoder().encode(JSON.stringify({ok:false,error:{code:'SIMULATION_ERROR',message:error instanceof Error?error.message:String(error)}})).buffer });
    }
  });
};
