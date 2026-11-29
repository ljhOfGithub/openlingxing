import type {Db} from './db.ts';

/** 将模拟订单及广告明细作为日度统计的唯一取数来源，避免各模块各自随机造总数。 */
export function reconcileSimulation(db:Db) {
  if (!['orders','order_items','listings','listing_daily_stats'].every(t=>db.has(t))) return;
  const cents=(value:number)=>Math.round(value*100);
  const allocate=(total:number,weights:number[])=>{
    const denominator=weights.reduce((a,b)=>a+b,0);
    const result=weights.map(w=>Math.floor(total*(denominator?w/denominator:1/Math.max(1,weights.length))));
    let remainder=total-result.reduce((a,b)=>a+b,0);
    for(let i=0;remainder>0&&result.length;i=(i+1)%result.length,remainder--) result[i]!++;
    return result;
  };
  const orders=db.all<any>("SELECT * FROM orders WHERE status <> 'cancelled'");
  const items=db.find<any>('order_items');
  const orderMap=new Map(orders.map(order=>[order.id,order]));
  const listings=new Map(db.find<any>('listings').map(row=>[row.id,row]));
  // 旧种子的多平台订单曾借用别店Listing；为每店建立对应的模拟销售链接。
  for(const item of items){
    const order=orderMap.get(item.order_id);if(!order||!item.sku_id)continue;
    let listing=listings.get(item.listing_id);
    if(!listing||listing.store_id!==order.store_id){
      listing=db.findOne<any>('listings',{store_id:order.store_id,sku_id:item.sku_id});
      if(!listing){
        const sku=db.findById<any>('skus',item.sku_id);
        listing=db.insert<any>('listings',{store_id:order.store_id,sku_id:item.sku_id,msku:`SIM-${sku?.sku??item.sku_id}`,asin:`SIM${String(order.store_id).padStart(2,'0')}${String(item.sku_id).padStart(6,'0')}`,title:item.title||sku?.name||'模拟商品',price:item.price,currency:order.currency,fulfillment:order.fulfillment,status:'active',notes:'本地模拟销售链接，未向平台刊登'});
      }
      listings.set(listing.id,listing);item.listing_id=listing.id;item.msku=listing.msku;item.asin=listing.asin;
    }
    item.store_id=order.store_id;
    db.update('order_items',item.id,{listing_id:item.listing_id,store_id:item.store_id,msku:item.msku,asin:item.asin});
  }
  const byOrder=new Map<number,any[]>();
  for(const item of items)byOrder.set(item.order_id,[...(byOrder.get(item.order_id)??[]),item]);
  const totals=new Map<string,{units:number;sales:number;orders:Set<number>;refunds:number;refundAmount:number}>();
  const storeDays=new Map<string,{sales:number;orders:Set<number>}>();
  for(const order of orders){
    const lines=(byOrder.get(order.id)??[]).filter(i=>i.listing_id);
    const denominator=lines.reduce((sum,i)=>sum+i.total,0);
    const amounts=allocate(cents(order.total),lines.map(i=>denominator?i.total:i.qty));
    for(const [index,item]of lines.entries()){
      const key=`${item.listing_id}:${order.purchase_date}`;
      const row=totals.get(key)??{units:0,sales:0,orders:new Set<number>(),refunds:0,refundAmount:0};
      row.units+=item.qty;row.sales+=amounts[index]!;row.orders.add(order.id);
      row.refunds+=item.refund_qty;row.refundAmount+=cents(item.refund_qty*item.price);
      totals.set(key,row);
    }
    const key=`${order.store_id}:${order.purchase_date}`;
    const row=storeDays.get(key)??{sales:0,orders:new Set<number>()};
    row.sales+=cents(order.total);row.orders.add(order.id);storeDays.set(key,row);
  }
  // 保留流量、排名和库存快照；销售、退款和广告金额由下面的明细重建。
  db.run('UPDATE listing_daily_stats SET units_ordered=0,sales_amount=0,orders_count=0,refunds=0,refund_amount=0,ad_impressions=0,ad_clicks=0,ad_spend=0,ad_sales=0,ad_orders=0');
  for(const [key,total]of totals){
    const colon=key.indexOf(':');const listingId=Number(key.slice(0,colon));const date=key.slice(colon+1);
    db.run('INSERT OR IGNORE INTO listing_daily_stats(listing_id,date) VALUES(?,?)',listingId,date);
    db.run('UPDATE listing_daily_stats SET units_ordered=?,sales_amount=?,orders_count=?,refunds=?,refund_amount=?,sessions=MAX(sessions,?),page_views=MAX(page_views,?) WHERE listing_id=? AND date=?',total.units,total.sales/100,total.orders.size,total.refunds,total.refundAmount/100,total.units*5,total.units*7,listingId,date);
  }
  if(!db.has('ad_stats'))return;
  const adGroups=new Map<string,any[]>();
  for(const row of db.find<any>('ad_stats')){
    const key=`${row.store_id}:${row.date}`;adGroups.set(key,[...(adGroups.get(key)??[]),row]);
  }
  for(const [key,rows]of adGroups){
    const total=storeDays.get(key);
    // 演示预算随订单规模生成，避免独立随机数让整个商家长期亏损数倍。
    // 无订单日仍保留少量广告成本，供无销售费用场景使用。
    const originalSpend=cents(rows.reduce((s,r)=>s+r.spend,0));
    const spend=allocate(Math.min(originalSpend,total?.sales?Math.floor(total.sales*0.18):200),rows.map(r=>r.spend));
    const sales=allocate(Math.min(cents(rows.reduce((s,r)=>s+r.sales,0)),Math.floor((total?.sales??0)*0.65)),rows.map(r=>r.sales));
    const orders=allocate(Math.min(rows.reduce((s,r)=>s+r.orders,0),Math.floor((total?.orders.size??0)*0.6)),rows.map(r=>r.orders));
    rows.forEach((row,i)=>{row.spend=spend[i]!/100;row.sales=sales[i]!/100;row.orders=orders[i]!;db.run('UPDATE ad_stats SET spend=?,sales=?,orders=? WHERE id=?',row.spend,row.sales,row.orders,row.id);});
    const [store,date]=key.split(':');
    const daily=db.all<any>('SELECT d.* FROM listing_daily_stats d JOIN listings l ON l.id=d.listing_id WHERE l.store_id=? AND d.date=? ORDER BY d.listing_id',Number(store),date);
    if(!daily.length)continue;
    const weights=daily.map(r=>r.sales_amount||0);
    const fields=[['ad_impressions','impressions',1],['ad_clicks','clicks',1],['ad_spend','spend',100],['ad_sales','sales',100],['ad_orders','orders',1]] as const;
    const values=fields.map(([,source,scale])=>allocate(Math.round(rows.reduce((s,r)=>s+r[source],0)*scale),weights));
    daily.forEach((row,i)=>db.run('UPDATE listing_daily_stats SET ad_impressions=?,ad_clicks=?,ad_spend=?,ad_sales=?,ad_orders=? WHERE listing_id=? AND date=?',values[0]![i],values[1]![i],values[2]![i]!/100,values[3]![i]!/100,values[4]![i],row.listing_id,date));
  }
}
