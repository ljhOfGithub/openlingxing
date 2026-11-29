import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { createApp, type AppHandle } from '../server/src/app.ts';
import { hashPassword } from '../server/src/lib/auth.ts';

let h: AppHandle;
let cookie = '';
async function call(method: string, path: string, body?: unknown, session = cookie) {
  return h.app.request(path, { method, headers: { Cookie: session, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
}
async function data(response: Response): Promise<any> {
  const body = await response.json() as any;
  expect(response.status, JSON.stringify(body)).toBeLessThan(400);
  return body.data;
}
async function login(username: string, password: string) {
  const response = await call('POST', '/api/auth/login', { username, password });
  expect(response.status).toBe(200);
  return response.headers.get('set-cookie')!.split(';')[0]!;
}
beforeAll(async () => {
  h = await createApp({ dbPath: ':memory:', seedDemo: true });
  cookie = await login('admin', 'admin123');
}, 120000);
afterAll(() => h?.close());

describe('运营全流程循环回归', () => {
  it('日元刊登草稿按有效币种汇率换算，而不是把低于1的汇率改为1', async () => {
    const store = h.db.findOne<any>('stores', { currency: 'JPY' });
    const template = h.db.findOne<any>('publish_templates', { platform: store.platform });
    const sku = h.db.find<any>('skus', { limit: 1 })[0];
    const task = await data(await call('POST', '/api/platform/publish', { store_id: store.id, template_id: template.id, sku_ids: [sku.id] }));
    const built = await data(await call('POST', `/api/platform/publish/${task.id}/build`, {}));
    const rate = h.db.findOne<any>('exchange_rates', { currency: 'JPY' }).rate;
    expect(built.drafts[0].currency).toBe('JPY');
    expect(built.drafts[0].price).toBe(Math.round(sku.unit_cost * 2 / rate * 100) / 100);
  });

  it('刊登模板指定币种时，标签和价格计算使用同一币种', async () => {
    const store = h.db.findOne<any>('stores', { currency: 'USD' });
    const template = await data(await call('POST', '/api/platform/templates', { name: '循环验收JPY模板', platform: store.platform, currency: 'JPY', price_multiplier: 1 }));
    const sku = h.db.find<any>('skus', { limit: 1 })[0];
    const task = await data(await call('POST', '/api/platform/publish', { store_id: store.id, template_id: template.id, sku_ids: [sku.id] }));
    const built = await data(await call('POST', `/api/platform/publish/${task.id}/build`, {}));
    expect(built.drafts[0].price).toBe(Math.round(sku.unit_cost * 2 / h.db.findOne<any>('exchange_rates', { currency: 'JPY' }).rate * 100) / 100);
  });

  it('邮件统计跟随当前店铺，不能在筛选后继续显示全店数量', async () => {
    const store = h.db.find<any>('stores', { limit: 1 })[0];
    const expected = h.db.count('cs_messages', { store_id: store.id, direction: 'inbound' });
    const report = await data(await call('GET', `/api/cs/email-stats?store_id=${store.id}`));
    expect(expected).toBeGreaterThan(0);
    expect(report.items[0].inbound).toBe(expected);
  });

  it('跟卖和上新监控同时按当前店铺筛选', async () => {
    const stores = h.db.find<any>('stores');
    for (const store of stores) {
      for (const endpoint of ['/api/tools/hijackers', '/api/tools/new-arrivals']) {
        const report = await data(await call('GET', `${endpoint}?store_id=${store.id}`));
        expect(report.items.every((row: any) => row.store_id === store.id), endpoint).toBe(true);
      }
    }
  });

  it('客服的邮件助手可读模型状态和自己的任务历史，不要求额外聊天权限', async () => {
    const cs = await login('sunli', 'demo123');
    const status = await call('GET', '/api/ai/status', undefined, cs);
    expect(status.status).toBe(200);
    const result = await data(await call('POST', '/api/ai/run', { task: 'email_reply', prompt: '循环验收：缺少配件，如何处理？' }, cs));
    expect(result.provider).toBe('local_rules');
    const history = await data(await call('GET', '/api/ai/history', undefined, cs));
    expect(history.some((row: any) => row.id === result.id)).toBe(true);
  });

  it('调价规则拒绝其他店铺竞品，避免不同币种价格直接比较', async () => {
    const listing = h.db.find<any>('listings', { limit: 1 })[0];
    const other = h.db.find<any>('stores').find((s: any) => s.id !== listing.store_id);
    const competitor = await data(await call('POST', '/api/tools/competitors', { store_id: other.id, asin: 'LOOP-CROSS', title: '跨店竞品', price: 1000, rating: 4, reviews_count: 1 }));
    const response = await call('POST', '/api/tools/repricers', { store_id: listing.store_id, listing_id: listing.id, competitor_id: competitor.id, name: '跨店调价回归', min_price: 1, max_price: 2000, step: 0.01 });
    expect(response.status).toBe(400);
  });

  it('客服导入非法邮件返回输入错误，并保持整批零写入', async () => {
    const before = h.db.count('cs_messages');
    const form = new FormData();
    form.append('file', new File(['subject,body,buyer_email\n有效标题,内容,bad-address\n'], 'invalid.csv', { type: 'text/csv' }));
    const response = await h.app.request('/api/cs/messages/import?store_id=1', { method: 'POST', headers: { Cookie: cookie }, body: form });
    expect(response.status).toBe(400);
    expect(h.db.count('cs_messages')).toBe(before);
  });

  it('客服有效邮件导入返回兼容计数与页面标准结果',async()=>{
    const form=new FormData();
    form.append('file',new File(['subject,body,buyer_email\n模拟咨询,模拟正文,demo@example.test\n'],'messages.csv',{type:'text/csv'}));
    const response=await h.app.request('/api/cs/messages/import?store_id=1',{method:'POST',headers:{Cookie:cookie},body:form});
    const report=await data(response);
    expect(report).toMatchObject({total:1,success:1,failed:0,imported:1,errors:[]});
    expect(h.db.findOne<any>('cs_messages',{subject:'模拟咨询'}).mode).toBe('demo');
  });

  it('限定店铺角色的销售列表、详情和写入必须限制在授权店铺', async () => {
    const store = h.db.find<any>('stores', { limit: 1 })[0];
    const role = h.db.insert<any>('roles', { code: 'loop-ops-scope', name: '循环验收限定运营', permissions: ['ops:*'], data_scope: { stores: [store.id] } });
    h.db.insert('users', { username: 'loop-ops-scope', name: '限定运营', password_hash: hashPassword('demo123'), role_id: role.id, status: 'active' });
    const scoped = await login('loop-ops-scope', 'demo123');
    for (const endpoint of ['/api/sales/orders', '/api/sales/listings', '/api/sales/customers']) {
      const report = await data(await call('GET', endpoint, undefined, scoped));
      expect(report.items.every((row: any) => row.store_id === store.id), endpoint).toBe(true);
    }
    const other = h.db.find<any>('orders').find((row: any) => row.store_id !== store.id);
    expect((await call('GET', `/api/sales/orders/${other.id}`, undefined, scoped)).status).toBe(403);
    expect((await call('PUT', `/api/sales/orders/${other.id}`, { notes: '不应写入' }, scoped)).status).toBe(403);
    expect(h.db.findById<any>('orders', other.id).notes).not.toBe('不应写入');
  });

  it('关键词观察按同日更新而非重复插入，试算返回明确估算结果', async () => {
    const monitor = h.db.find<any>('keyword_monitors', { limit: 1 })[0];
    const body = { date: '2026-11-29', organic_rank: 7, sponsored_rank: 3 };
    await data(await call('POST', `/api/tools/keywords/${monitor.id}/observe`, body));
    await data(await call('POST', `/api/tools/keywords/${monitor.id}/observe`, { ...body, organic_rank: 4 }));
    const rows = h.db.find<any>('keyword_rank_history', { where: { monitor_id: monitor.id, date: body.date } });
    expect(rows.length).toBe(1);
    expect(rows[0].organic_rank).toBe(4);
    const pricing = await data(await call('POST', '/api/tools/pricing', { price: 29.99, landedCostCny: 30, dims: { weightGrams: 200, lengthCm: 15, widthCm: 10, heightCm: 5 } }));
    expect(Number.isFinite(pricing.profitCny ?? pricing.profit)).toBe(true);
  });

  it('售后工单创建解决后拒绝再次解决，并可打印新发票', async () => {
    const order = h.db.find<any>('orders', { limit: 1 })[0];
    const ticket = await data(await call('POST', '/api/cs/tickets', { store_id: order.store_id, order_id: order.id, subject: '循环验收售后', description: '收到商品缺少配件' }));
    const resolved = await data(await call('POST', `/api/cs/tickets/${ticket.id}/resolve`, { resolution: '演示补发方案已记录' }));
    expect(resolved.status).toBe('resolved');
    expect((await call('POST', `/api/cs/tickets/${ticket.id}/resolve`, { resolution: '重复处理' })).status).toBe(400);
    const invoice = await data(await call('POST', '/api/cs/invoices', { store_id: order.store_id, order_id: order.id, company: '循环验收模拟公司', address: '演示地址' }));
    const printed = await call('GET', `/api/cs/invoices/${invoice.id}/print`);
    expect(printed.status).toBe(200);
    expect(await printed.text()).toContain(invoice.invoice_no);
  });

  it('运营日志编辑更新实际记录，客户详情显示关联的售后退货', async () => {
    const listing = h.db.find<any>('listings', {limit:1})[0];
    const log = await data(await call('POST','/api/sales/ops-logs',{listing_id:listing.id,content:'循环验收原始记录'}));
    const updated = await data(await call('PUT',`/api/sales/ops-logs/${log.id}`,{content:'循环验收已编辑'}));
    expect(updated.content).toBe('循环验收已编辑');
    const order = h.db.find<any>('orders').find((row:any)=>row.customer_id&&['shipped','delivered'].includes(row.status)&&!h.db.count('rma_orders',{order_id:row.id}));
    const item = h.db.findOne<any>('order_items',{order_id:order.id});
    const rma = await data(await call('POST','/api/cs/rma',{store_id:order.store_id,order_id:order.id,sku_id:item.sku_id,qty:1,reason:'循环验收退货'}));
    const customer = await data(await call('GET',`/api/sales/customers/${order.customer_id}`));
    expect(customer.rmas.some((r:any)=>r.id===rma.id)).toBe(true);
  });

  it('Listing近30天销量汇总所有日期，不能把一天数据作为总量', async () => {
    const listing = h.db.find<any>('listings',{limit:1})[0];
    const expected = h.db.get<any>("SELECT COALESCE(SUM(i.qty),0) n FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.listing_id=? AND o.status NOT IN ('cancelled','canceled') AND o.purchase_date BETWEEN date('now','-29 day') AND date('now')", listing.id).n;
    const result = await data(await call('GET',`/api/sales/listings?keyword=${encodeURIComponent(listing.msku)}`));
    expect(result.items.find((r:any)=>r.id===listing.id).units_30d).toBe(expected);
  });

  it('新建和取消订单后，概览、Listing销量、日趋势与详情合计立即一致', async () => {
    const listing=h.db.find<any>('listings',{limit:1})[0];
    const before=await data(await call('GET',`/api/sales/overview?store_id=${listing.store_id}`));
    const detail=await data(await call('GET',`/api/sales/listings/${listing.id}`));
    const order=await data(await call('POST','/api/sales/orders',{store_id:listing.store_id,customer:{name:'模拟即时统计买家'},items:[{sku_id:listing.sku_id,listing_id:listing.id,qty:3,price:11}],shipping:2}));
    expect(h.db.findOne<any>('order_items',{order_id:order.id}).listing_id).toBe(listing.id);
    const after=await data(await call('GET',`/api/sales/overview?store_id=${listing.store_id}`));
    expect(after.totals.units-before.totals.units).toBe(3);
    expect(after.totals.orders-before.totals.orders).toBe(1);
    expect(after.totals.sales_cny-before.totals.sales_cny).toBeCloseTo(order.total*order.exchange_rate,6);
    const updated=await data(await call('GET',`/api/sales/listings/${listing.id}`));
    expect(updated.units_30d-detail.units_30d).toBe(3);
    expect(updated.totals_30d.units-detail.totals_30d.units).toBe(3);
    expect(updated.totals_30d.sales-detail.totals_30d.sales).toBeCloseTo(order.total,6);
    expect(updated.daily.reduce((n:number,r:any)=>n+r.units_ordered,0)).toBe(updated.totals_30d.units);
    await data(await call('POST',`/api/sales/orders/${order.id}/cancel`,{reason:'模拟撤销'}));
    const cancelled=await data(await call('GET',`/api/sales/overview?store_id=${listing.store_id}`));
    expect(cancelled.totals.units).toBe(before.totals.units);
    expect(cancelled.totals.sales_cny).toBeCloseTo(before.totals.sales_cny,6);
    const invalidStore=h.db.find<any>('stores').find((s:any)=>s.id!==listing.store_id);
    const orders=h.db.count('orders'),customers=h.db.count('customers');
    expect((await call('POST','/api/sales/orders',{store_id:invalidStore.id,customer:{name:'错误关联模拟买家'},items:[{sku_id:listing.sku_id,listing_id:listing.id,qty:1,price:11}]})).status).toBe(400);
    expect(h.db.count('orders')).toBe(orders);expect(h.db.count('customers')).toBe(customers);
  });

  it('规则测试只预览命中数，不修改订单和规则计数', async () => {
    const rule = await data(await call('POST','/api/sales/rules',{name:'只读试运行回归',type:'flag_exception',conditions:[{field:'status',op:'eq',value:'awaiting_shipment'}],actions:{exception:'loop_test_only'}}));
    const before = h.db.all<any>('SELECT id,status,exception,rule_applied FROM orders ORDER BY id');
    const preview = await data(await call('POST',`/api/sales/rules/${rule.id}/test`,{}));
    expect(preview.reduce((n:number,r:any)=>n+r.affected,0)).toBeGreaterThan(0);
    expect(h.db.all('SELECT id,status,exception,rule_applied FROM orders ORDER BY id')).toEqual(before);
    expect(h.db.findById<any>('order_rules',rule.id).hit_count).toBe(0);
  });

  it('整行拆单不复制商品明细，且税费折扣运费和总金额守恒', async () => {
    const skus=h.db.find<any>('skus',{limit:2});
    const order=await data(await call('POST','/api/sales/orders',{store_id:1,customer:{name:'拆单模拟买家'},items:[{sku_id:skus[0].id,qty:2,price:10},{sku_id:skus[1].id,qty:1,price:20}],shipping:6}));
    h.db.update('orders',order.id,{tax:4,discount:5,total:45});
    const before=h.db.count('order_items');
    const children=await data(await call('POST',`/api/sales/orders/${order.id}/split`,{}));
    const ids=[order.id,...children.map((r:any)=>r.id)];
    const orders=ids.map(id=>h.db.findById<any>('orders',id));
    expect(h.db.count('order_items')).toBe(before);
    expect(orders.reduce((n,r)=>n+r.qty,0)).toBe(3);
    for(const [field,expected] of [['subtotal',40],['shipping',6],['tax',4],['discount',5],['total',45]] as const)
      expect(orders.reduce((n,r)=>n+r[field],0),field).toBeCloseTo(expected,2);
    for(const row of orders){
      const lines=h.db.find<any>('order_items',{where:{order_id:row.id}});
      expect(lines.reduce((n,l)=>n+l.qty,0)).toBe(row.qty);
      expect(row.total).toBeCloseTo(row.subtotal+row.shipping+row.tax-row.discount,2);
    }
  });

  it('同一订单可连续按数量拆分，不因编号重复而丢失数量', async () => {
    const sku=h.db.find<any>('skus',{limit:1})[0];
    const order=await data(await call('POST','/api/sales/orders',{store_id:1,customer:{name:'连续拆单模拟买家'},items:[{sku_id:sku.id,qty:4,price:10}]}));
    const line=h.db.findOne<any>('order_items',{order_id:order.id});
    const first=await data(await call('POST',`/api/sales/orders/${order.id}/split`,{item_quantities:{[line.id]:1}}));
    const second=await data(await call('POST',`/api/sales/orders/${order.id}/split`,{item_quantities:{[line.id]:1}}));
    expect(first[0].order_no).not.toBe(second[0].order_no);
    expect(h.db.findById<any>('orders',order.id).qty+first[0].qty+second[0].qty).toBe(4);
  });

  it('自发货从所选仓真实扣库和写历史成本，重复标发不再次扣库', async()=>{
    const stock=h.db.find<any>('stock').find((s:any)=>s.available-s.reserved>=3);
    const before={...stock};
    const order=await data(await call('POST','/api/sales/orders',{store_id:1,warehouse_id:stock.warehouse_id,customer:{name:'扣库验收模拟买家'},items:[{sku_id:stock.sku_id,qty:2,price:12}]}));
    const shipped=await data(await call('POST',`/api/sales/orders/${order.id}/ship`,{tracking_no:'DEMO-LOOP-SHIP'}));
    expect(shipped.inventory.posted).toBe(true);
    expect(h.db.findOne<any>('stock',{sku_id:stock.sku_id,warehouse_id:stock.warehouse_id}).available).toBe(before.available-2);
    expect(h.db.count('stock_movements',{ref_type:'sales_order',ref_id:String(order.id)})).toBe(1);
    expect(h.db.findOne<any>('order_items',{order_id:order.id}).unit_cost_cny).toBeGreaterThan(0);
    expect((await call('POST',`/api/sales/orders/${order.id}/ship`,{})).status).toBe(400);
    expect(h.db.count('stock_movements',{ref_type:'sales_order',ref_id:String(order.id)})).toBe(1);
  });

  it('自发货多SKU库存不足时，已处理行和订单状态一起回滚',async()=>{
    const rows=h.db.find<any>('stock').filter((s:any)=>s.available-s.reserved>=2);
    const first=rows[0], second=rows.find((s:any)=>s.warehouse_id===first.warehouse_id&&s.sku_id!==first.sku_id);
    const order=await data(await call('POST','/api/sales/orders',{store_id:1,warehouse_id:first.warehouse_id,customer:{name:'不足回滚模拟买家'},items:[{sku_id:first.sku_id,qty:1,price:12},{sku_id:second.sku_id,qty:second.available+1,price:12}]}));
    expect((await call('POST',`/api/sales/orders/${order.id}/ship`,{})).status).toBe(409);
    expect(h.db.findOne<any>('stock',{sku_id:first.sku_id,warehouse_id:first.warehouse_id}).available).toBe(first.available);
    expect(h.db.findById<any>('orders',order.id).status).toBe('awaiting_shipment');
    expect(h.db.count('stock_movements',{ref_type:'sales_order',ref_id:String(order.id)})).toBe(0);
  });

  it('波次拣货到发货实际扣库，状态重放不再次出库',async()=>{
    const stock=h.db.find<any>('stock').find((s:any)=>s.available-s.reserved>=4);
    const orders=[];
    for(let i=0;i<2;i++) orders.push(await data(await call('POST','/api/sales/orders',{store_id:1,warehouse_id:stock.warehouse_id,customer:{name:`波次验收模拟买家${i}`},items:[{sku_id:stock.sku_id,qty:1,price:10}]})));
    const wave=await data(await call('POST','/api/sales/waves',{order_ids:orders.map(o=>o.id),warehouse_id:stock.warehouse_id}));
    for(const status of ['picking','picked','packed','shipped']) expect((await data(await call('PUT',`/api/sales/waves/${wave.id}/status`,{status}))).status).toBe(status);
    expect(h.db.findOne<any>('stock',{sku_id:stock.sku_id,warehouse_id:stock.warehouse_id}).available).toBe(stock.available-2);
    expect((await call('PUT',`/api/sales/waves/${wave.id}/status`,{status:'shipped'})).status).toBe(400);
  });

  it('订单导入逐行拒绝负数数量，并记录店铺实际汇率',async()=>{
    const store=h.db.findOne<any>('stores',{currency:'USD'});
    const sku=h.db.find<any>('skus',{limit:1})[0];
    const form=new FormData();
    form.append('file',new File([`order_no,msku,qty,price,buyer_name,purchase_date\nLOOP-IMPORT-BAD,${sku.sku},-2,10,模拟买家,2026-11-29\nLOOP-IMPORT-GOOD,${sku.sku},2,10,模拟买家,2026-11-29\n`],'orders.csv',{type:'text/csv'}));
    const response=await h.app.request(`/api/sales/orders/import?store_id=${store.id}`,{method:'POST',headers:{Cookie:cookie},body:form});
    const report=await data(response);
    expect(report.success).toBe(1);expect(report.failed).toBe(1);
    expect(h.db.count('orders',{order_no:'LOOP-IMPORT-BAD'})).toBe(0);
    expect(h.db.findOne<any>('orders',{order_no:'LOOP-IMPORT-GOOD'}).exchange_rate).toBe(h.db.findOne<any>('exchange_rates',{currency:store.currency}).rate);
  });

  it('默认多平台模拟数据覆盖各阶段，已完成任务不能重放',async()=>{
    for(const status of ['draft','draft_ready','local_created']) expect(h.db.count('publish_tasks',{status})).toBeGreaterThan(0);
    for(const status of ['draft','in_transit','received']) expect(h.db.count('platform_stocking',{status})).toBeGreaterThan(0);
    const task=h.db.findOne<any>('publish_tasks',{status:'local_created'}), count=h.db.count('listings');
    expect((await call('POST',`/api/platform/publish/${task.id}/create-local`,{})).status).toBe(400);
    expect(h.db.count('listings')).toBe(count);
    const received=h.db.findOne<any>('platform_stocking',{status:'received'});
    const movementCount=h.db.count('stock_movements',{ref_type:'platform_stocking',ref_id:String(received.id)});
    expect(movementCount).toBe(2);
    const receivedMoves=h.db.find<any>('stock_movements',{where:{ref_type:'platform_stocking',ref_id:String(received.id)}});
    expect(receivedMoves[0].unit_cost).toBeCloseTo(received.unit_cost_cny,6);
    expect(receivedMoves[1].unit_cost).toBeCloseTo(received.unit_cost_cny,6);
    expect((await call('POST',`/api/platform/stocking/${received.id}/receive`,{})).status).toBe(400);
    expect(h.db.count('stock_movements',{ref_type:'platform_stocking',ref_id:String(received.id)})).toBe(movementCount);
    const transit=h.db.findOne<any>('platform_stocking',{status:'in_transit'});
    expect((await data(await call('POST',`/api/platform/stocking/${transit.id}/receive`,{}))).status).toBe('received');
    expect(h.db.count('stock_movements',{ref_type:'platform_stocking',ref_id:String(transit.id)})).toBe(2);
    const transitMoves=h.db.find<any>('stock_movements',{where:{ref_type:'platform_stocking',ref_id:String(transit.id)}});
    expect(transitMoves.every((row:any)=>Math.abs(row.unit_cost-transit.unit_cost_cny)<0.000001)).toBe(true);
  });

  it('模拟专利与AI历史明确标记来源，客服种子含已签收入库和发票',async()=>{
    const patents=await data(await call('GET','/api/tools/patents'));
    expect(patents.items.length).toBeGreaterThan(0);
    expect(patents.items.every((r:any)=>r.number.startsWith('DEMO-')&&r.source==='demo'&&r.title.includes('非真实检索结果'))).toBe(true);
    const history=await data(await call('GET','/api/ai/history'));
    expect(history.some((r:any)=>r.prompt.startsWith('模拟任务')&&r.provider==='local_rules')).toBe(true);
    const rma=h.db.findOne<any>('rma_orders',{status:'received'});
    expect(h.db.count('stock_movements',{ref_type:'rma',ref_id:String(rma.id),type:'return_in'})).toBe(1);
    const returned=h.db.findOne<any>('stock_movements',{ref_type:'rma',ref_id:String(rma.id),type:'return_in'});
    const purchased=h.db.findOne<any>('order_items',{order_id:rma.order_id,sku_id:rma.sku_id});
    expect(returned.unit_cost).toBeCloseTo(purchased.unit_cost_cny,6);
    expect(h.db.count('customer_invoices')).toBeGreaterThan(0);
  });

  it('未发货不能退货入库，同SKU多明细按总数量和历史加权成本退货',async()=>{
    const sku=h.db.find<any>('skus',{limit:1})[0],warehouse=h.db.findOne<any>('warehouses',{is_default:true});
    const order=await data(await call('POST','/api/sales/orders',{store_id:1,warehouse_id:warehouse.id,customer:{name:'退货闭环模拟买家'},items:[{sku_id:sku.id,qty:1,price:10},{sku_id:sku.id,qty:1,price:10}]}));
    const request={store_id:1,order_id:order.id,sku_id:sku.id,qty:2,reason:'模拟退货'};
    const before=h.db.count('rma_orders');
    expect((await call('POST','/api/cs/rma',request)).status).toBe(400);
    expect(h.db.count('rma_orders')).toBe(before);
    await data(await call('POST',`/api/sales/orders/${order.id}/ship`,{tracking_no:'DEMO-RMA-LOOP'}));
    const item=h.db.findOne<any>('order_items',{order_id:order.id});
    const rma=await data(await call('POST','/api/cs/rma',request));
    expect((await call('POST','/api/cs/rma',{...request,qty:1})).status).toBe(400);
    await data(await call('POST',`/api/cs/rma/${rma.id}/receive`,{warehouse_id:warehouse.id}));
    const movement=h.db.findOne<any>('stock_movements',{ref_type:'rma',ref_id:String(rma.id)});
    expect(movement.qty).toBe(2);expect(movement.unit_cost).toBeCloseTo(item.unit_cost_cny,4);
    expect((await call('POST',`/api/cs/rma/${rma.id}/receive`,{warehouse_id:warehouse.id})).status).toBe(400);
  });

  it('限定店铺角色可建自己的规则，不能修改全店规则或批量改别店Listing',async()=>{
    const role=h.db.findOne<any>('roles',{code:'loop-ops-scope'});
    const scoped=await login('loop-ops-scope','demo123');
    const allowed=(role.data_scope.stores as number[])[0]!;
    const own=h.db.findOne<any>('listings',{store_id:allowed});
    const other=h.db.find<any>('listings').find((row:any)=>row.store_id!==allowed);
    const price=own.price;
    expect((await call('POST','/api/sales/listings/bulk',{ids:[own.id,other.id],patch:{price_pct:10}},scoped)).status).toBe(403);
    expect(h.db.findById<any>('listings',own.id).price).toBe(price);
    const globalRule=h.db.findOne<any>('order_rules',{name:'只读试运行回归'});
    expect((await call('PUT',`/api/sales/rules/${globalRule.id}`,{name:'不应修改'},scoped)).status).toBe(403);
    const rule=await data(await call('POST','/api/sales/rules',{name:'授权店铺规则',type:'flag_exception',conditions:[],actions:{exception:'loop_scoped'},enabled:false},scoped));
    expect(rule.enabled).toBe(false);
    expect(rule.conditions.some((r:any)=>r.field==='store_id'&&r.value.includes(allowed))).toBe(true);
    const overview=await data(await call('GET','/api/sales/overview',undefined,scoped));
    expect(overview.by_store.every((r:any)=>r.store_id===allowed)).toBe(true);
  });
});
