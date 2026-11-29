import {describe,it,expect,beforeAll,afterAll} from 'vitest';
import {createApp,type AppHandle} from '../server/src/app.ts';
let h:AppHandle;
beforeAll(async()=>{h=await createApp({dbPath:':memory:',seedDemo:true});},120000);
afterAll(()=>h?.close());
describe('跨模块模拟数据一致性',()=>{
  it('每条模拟明细的店铺、销售链接和订单属于同一店铺',()=>{
    const invalid=h.db.get<any>('SELECT COUNT(*) n FROM order_items i JOIN orders o ON o.id=i.order_id JOIN listings l ON l.id=i.listing_id WHERE i.store_id<>o.store_id OR l.store_id<>o.store_id');expect(invalid.n).toBe(0);
  });
  it('订单销售额和销量与销售日表按店铺汇总一致',()=>{
    for(const store of h.db.find<any>('stores')){
      const order=h.db.get<any>("SELECT COALESCE(SUM(total),0) sales,COALESCE(SUM(qty),0) units FROM orders WHERE store_id=? AND status <> 'cancelled'",store.id);
      const daily=h.db.get<any>('SELECT COALESCE(SUM(d.sales_amount),0) sales,COALESCE(SUM(d.units_ordered),0) units FROM listing_daily_stats d JOIN listings l ON l.id=d.listing_id WHERE l.store_id=?',store.id);
      expect(daily.sales,store.name).toBeCloseTo(order.sales,2);expect(daily.units,store.name).toBe(order.units);
    }
  });
  it('广告明细和销售日表同店同日的花费、销售额与点击完全一致',()=>{
    const days=h.db.all<any>('SELECT store_id,date,SUM(spend) spend,SUM(sales) sales,SUM(clicks) clicks FROM ad_stats GROUP BY store_id,date');
    for(const row of days){const daily=h.db.get<any>('SELECT SUM(d.ad_spend) spend,SUM(d.ad_sales) sales,SUM(d.ad_clicks) clicks FROM listing_daily_stats d JOIN listings l ON l.id=d.listing_id WHERE l.store_id=? AND d.date=?',row.store_id,row.date);expect(daily.spend).toBeCloseTo(row.spend,2);expect(daily.sales).toBeCloseTo(row.sales,2);expect(daily.clicks).toBe(row.clicks);}
  });
  it('模拟广告归因收入不超过实际订单收入',()=>{
    const rows=h.db.all<any>("SELECT a.store_id,a.date,SUM(a.sales) ad_sales,(SELECT COALESCE(SUM(o.total),0) FROM orders o WHERE o.store_id=a.store_id AND o.purchase_date=a.date AND o.status <> 'cancelled') actual_sales FROM ad_stats a GROUP BY a.store_id,a.date");
    expect(rows.every(r=>r.ad_sales<=r.actual_sales+0.01)).toBe(true);
  });
  it('演示预算与同店同日订单规模匹配，无订单日保留小额成本',()=>{
    const rows=h.db.all<any>("SELECT a.store_id,a.date,SUM(a.spend) spend,(SELECT COALESCE(SUM(o.total),0) FROM orders o WHERE o.store_id=a.store_id AND o.purchase_date=a.date AND o.status <> 'cancelled') sales FROM ad_stats a GROUP BY a.store_id,a.date");
    expect(rows.every(r=>r.spend <= (r.sales?r.sales*0.18:2)+0.01)).toBe(true);
  });
});
