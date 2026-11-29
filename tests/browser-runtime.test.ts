import { beforeAll,afterAll,describe,it,expect } from 'vitest';
import { createRequire } from 'node:module';
import { Buffer as BrowserBuffer } from 'buffer/';
import { initializeSqlite,databaseBytes,DatabaseSync } from '../web/src/demo/sqlite.ts';
import { createApp,type AppHandle } from '../server/src/app.ts';
import { randomBytes,scryptSync } from '../web/src/demo/crypto.ts';
import {getBrowserCookie} from '../web/src/demo/auth.ts';
import {adaptFileResponse} from '../web/src/demo/files.ts';
const nativeRequire=createRequire(import.meta.url);
const nativeFs=nativeRequire('node:fs');
const nativeCrypto=nativeRequire('node:crypto');
let h:AppHandle; let cookie=''; const originalBuffer=globalThis.Buffer;
const req=async(method:string,path:string,body?:unknown):Promise<Response>=>{
  const headers={...(cookie?{Authorization:`Bearer ${cookie.slice(cookie.indexOf('=')+1)}`} : {}),...(body instanceof FormData?{}:{'Content-Type':'application/json'})};
  const response=await h.app.request(path,{method,headers,body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
  return adaptFileResponse(method,path,response,url=>h.app.request(url,{headers}));
};
beforeAll(async()=>{
  (globalThis as any).Buffer=BrowserBuffer;
  const root=new URL('../',import.meta.url);
  await initializeSqlite(new Uint8Array(nativeFs.readFileSync(new URL('web/public/demo/seed.sqlite',root))),nativeFs.realpathSync(new URL('node_modules/sql.js/dist/sql-wasm.wasm',root)));
  h=await createApp({dbPath:'browser.sqlite',seedDemo:false});
  expect(h.db.raw).toBeInstanceOf(DatabaseSync);
  expect(h.db.count('stores')).toBeGreaterThan(0);
  const response=await req('POST','/api/auth/login',{username:'admin',password:'admin123'});
  expect(response.status,await response.clone().text()).toBe(200);
  cookie=getBrowserCookie();expect(cookie).toMatch(/^olx_session=.+/);
});
afterAll(()=>{h?.close();globalThis.Buffer=originalBuffer;});
describe('浏览器 SQLite 与实际业务运行时',()=>{
  it('图片上传可直接预览、保存到产品并保留原文件字节',async()=>{
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="blue"/></svg>';
    const body=new FormData();body.append('file',new Blob([svg],{type:'image/svg+xml'}),'preview.svg');
    const response=await req('POST','/api/files/upload?purpose=image',body);expect(response.status).toBe(200);
    const {data}=await response.json() as {data:{id:number;url:string}};
    expect(data.url).toBe(`data:image/svg+xml;base64,${BrowserBuffer.from(svg).toString('base64')}`);
    expect(await(await req('GET',`/api/files/${data.id}`)).text()).toBe(svg);
    const product=h.db.find<any>('products',{limit:1})[0];
    expect((await req('PUT',`/api/catalog/products/${product.id}`,{images:[data.url]})).status).toBe(200);
    const saved=await(await req('GET',`/api/catalog/products/${product.id}`)).json() as {data:{images:string[]}};
    expect(saved.data.images).toEqual([data.url]);
  });
  it('套餐字段在 WASM 中保持可渲染的数组类型',async()=>{
    const response=await req('GET','/api/system/subscription');expect(response.status).toBe(200);
    const {data}=await response.json() as {data:{plans:Array<{features:unknown;is_current:boolean}>;current:{addons:unknown}}};expect(data.plans.length).toBeGreaterThan(0);
    for(const plan of data.plans){expect(Array.isArray(plan.features)).toBe(true);expect(typeof plan.is_current).toBe('boolean');}
    expect(Array.isArray(data.current.addons)).toBe(true);
  });
  it('密码算法与 Node 一致且支持 URL安全令牌',()=>{
    expect(scryptSync('admin123','test-salt',64).toString('hex')).toBe(nativeCrypto.scryptSync('admin123','test-salt',64).toString('hex'));
    expect(randomBytes(32).toString('base64url')).toMatch(/^[A-Za-z0-9_-]+$/);
  });
  it('全部非参数只读接口在模拟库中可执行',async()=>{
    const paths=[...new Set(h.app.routes.filter(r=>r.method==='GET'&&r.path.startsWith('/api/')&&!/[:*]/.test(r.path)).map(r=>r.path))];
    expect(paths.length).toBeGreaterThan(100);
    const failures=[];
    for(const path of paths){const url=path==='/api/ads/amc/report'?`${path}?store_id=${h.db.find<any>('stores',{limit:1})[0].id}`:path;const response=await req('GET',url);if(response.status>=400)failures.push({path,status:response.status,body:await response.text()});}
    nativeFs.mkdirSync('artifacts/loop-20261129',{recursive:true});
    nativeFs.writeFileSync('artifacts/loop-20261129/browser-api-coverage.json',JSON.stringify({count:paths.length,paths,failures},null,2));
    expect(failures).toEqual([]);
  });
  it('创建编辑导出费用能实际持久化到 SQLite 字节',async()=>{
    const store=h.db.find<any>('stores',{limit:1})[0];
    const created=await req('POST','/api/finance/expenses',{store_id:store.id,name:'浏览器运行时回归费用',date:new Date().toISOString().slice(0,10),amount:12.34,currency:'CNY'});
    expect(created.status,await created.clone().text()).toBe(201);
    const id=((await created.json()) as {data:{id:number}}).data.id;
    expect((await req('PUT',`/api/finance/expenses/${id}`,{name:'已编辑的浏览器费用'})).status).toBe(200);
    expect(h.db.findById<any>('expenses',id).name).toBe('已编辑的浏览器费用');
    const download=await req('GET','/api/finance/expenses?export=1');expect(download.status).toBe(200);expect(await download.text()).toContain('已编辑的浏览器费用');
    expect(databaseBytes().length).toBeGreaterThan(1000000);
  });
  it('真实业务验证拒绝幽灵店铺而非假成功',async()=>{
    const response=await req('POST','/api/finance/expenses',{store_id:999999,name:'不可创建',date:'2026-11-29',amount:1});
    expect(response.status).toBe(400);
  });
});
