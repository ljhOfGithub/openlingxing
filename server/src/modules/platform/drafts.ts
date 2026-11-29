import type { Db } from '../../db/db.ts';
import { badRequest } from '../../lib/http.ts';
import { requireRow } from '../../lib/resource.ts';

/** 本地接口与模拟种子使用同一套草稿生成规则。 */
export function buildPublishDrafts(db: Db, task: {store_id:number;template_id:number;sku_ids:number[]}) {
  const template = requireRow(db,'publish_templates',task.template_id);
  const store = requireRow(db,'stores',task.store_id);
  if (template.platform !== store.platform) throw badRequest('刊登模板与店铺平台不匹配');
  if (new Set(task.sku_ids).size !== task.sku_ids.length) throw badRequest('刊登 SKU 不能重复');
  const currency = template.currency || store.currency;
  const rate = db.findOne<any>('exchange_rates',{currency})?.rate;
  if (!Number.isFinite(rate) || rate <= 0) throw badRequest(`币种 ${currency} 未配置有效汇率`);
  return task.sku_ids.map((id) => {
    const sku=requireRow(db,'skus',id);
    return {
      sku_id:id,store_id:store.id,msku:`${store.code}-${sku.sku}`,
      asin:`LOCAL${String(id).padStart(5,'0')}`,
      title:`${sku.name}${template.title_suffix ?? ''}`,
      price:Math.round(sku.unit_cost * 2 * template.price_multiplier / rate * 100)/100,
      currency,fulfillment:'FBM',status:'draft',
      notes:template.description ?? '本地刊登草稿，未提交平台',
    };
  });
}
