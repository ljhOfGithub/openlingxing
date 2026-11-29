import {beforeAll,afterAll,it,expect} from 'vitest';
import {createApp,type AppHandle} from '../server/src/app.ts';
let h:AppHandle;let cookie='';let profit:any;let board:any;
const call=(method:string,url:string,body?:unknown)=>h.app.request(url,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
async function login(username:string){const response=await call('POST','/api/auth/login',{username,password:'demo123'});expect(response.status).toBe(200);cookie=response.headers.get('set-cookie')!.split(';')[0]!;}
beforeAll(async()=>{h=await createApp({dbPath:':memory:',modules:['system','catalog','sales','inventory','purchase','ads','finance','stats','bi'],seedDemo:true});profit=h.db.find<any>('bi_datasets',{where:{kind:'profit'},limit:1})[0];board=h.db.find<any>('bi_dashboards',{limit:1})[0];},120000);
afterAll(()=>h?.close());
it('无财务权限的运营角色不能通过BI接口绕过利润权限',async()=>{await login('zhangxiao');expect((await call('POST','/api/bi/query',{dataset_id:profit.id,dimension:'day',metric:'profit'})).status).toBe(403);expect((await call('GET',`/api/bi/datasets/${profit.id}/query`)).status).toBe(403);expect((await call('GET',`/api/bi/datasets/${profit.id}/options`)).status).toBe(403);});
it('驾驶舱只返回当前角色可读取的图表，不把受限利润数据带回浏览器',async()=>{await login('zhangxiao');const response=await call('GET',`/api/bi/dashboards/${board.id}/view`);expect(response.status).toBe(200);const {data}=await response.json() as any;expect(data.charts.length).toBeGreaterThan(0);expect(data.charts.every((chart:any)=>h.db.findById<any>('bi_datasets',chart.dataset_id)!.kind!=='profit')).toBe(true);expect(data.hidden_charts).toBeGreaterThan(0);});
it('具有财务权限的角色仍可正常查询利润数据集',async()=>{await login('zhoumin');const response=await call('POST','/api/bi/query',{dataset_id:profit.id,dimension:'day',metric:'profit'});expect(response.status).toBe(200);const {data}=await response.json() as any;expect(data.items.length).toBeGreaterThan(0);});
