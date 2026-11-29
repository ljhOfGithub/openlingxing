import {beforeAll,afterAll,it,expect} from 'vitest';
import {createApp,type AppHandle} from '../server/src/app.ts';
let h:AppHandle;let cookie='';
type SubscriptionResponse={data:{plans:Array<{code:string;features:string[];is_current:boolean}>;current:{addons:unknown[];plan_code:string}}};
beforeAll(async()=>{h=await createApp({dbPath:':memory:',modules:['system'],seedDemo:true});const r=await h.app.request('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin123'})});cookie=r.headers.get('set-cookie')!.split(';')[0]!;});
afterAll(()=>h.close());
it('套餐接口返回可直接渲染的功能数组、布尔标记和附加项',async()=>{
  const response=await h.app.request('/api/system/subscription',{headers:{Cookie:cookie}});
  expect(response.status).toBe(200);const {data}=await response.json() as SubscriptionResponse;
  expect(data.plans).toHaveLength(3);
  for(const plan of data.plans){expect(Array.isArray(plan.features),plan.code).toBe(true);expect(plan.features.every((f:unknown)=>typeof f==='string')).toBe(true);expect(typeof plan.is_current).toBe('boolean');}
  expect(Array.isArray(data.current.addons)).toBe(true);
});
it('模拟切换后附加项仍返回数组且仅有一个当前套餐',async()=>{
  const response=await h.app.request('/api/system/subscription',{method:'PUT',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({plan_code:'free',seats:1})});
  expect(response.status).toBe(200);expect(Array.isArray((await response.json() as {data:{addons:unknown}}).data.addons)).toBe(true);
  const {data}=await (await h.app.request('/api/system/subscription',{headers:{Cookie:cookie}})).json() as SubscriptionResponse;
  expect(data.current.plan_code).toBe('free');expect(data.plans.filter((p:any)=>p.is_current).map((p:any)=>p.code)).toEqual(['free']);
});
