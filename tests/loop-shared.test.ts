import {describe,it,expect,beforeAll,afterAll} from 'vitest';
import {createApp,type AppHandle} from '../server/src/app.ts';
import {dateField} from '../server/src/lib/resource.ts';
let h:AppHandle;let cookie='';
beforeAll(async()=>{h=await createApp({dbPath:':memory:',seedDemo:true});const r=await h.app.request('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin123'})});cookie=r.headers.get('set-cookie')!.split(';')[0]!;});
afterAll(()=>h?.close());
describe('通用输入不变量',()=>{
  it.each(['2026-02-29','2026-02-31','2026-13-01','2026-00-01','2026-11-31','x'])('拒绝不存在日历日期 %s',value=>expect(dateField.safeParse(value).success).toBe(false));
  it.each(['2024-02-29','2026-11-29'])('接受真实日期 %s',value=>expect(dateField.parse(value)).toBe(value));
  it('所有storeScoped资源拒绝无效店铺，且不会创建孤儿记录',async()=>{
    const before=h.db.count('expenses');
    const response=await h.app.request('/api/finance/expenses',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({store_id:999999,name:'无效店铺',date:'2026-11-29',amount:1,currency:'CNY'})});
    expect(response.status).toBe(400);expect(h.db.count('expenses')).toBe(before);
  });
});
