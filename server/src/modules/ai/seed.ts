import type { SeedDef } from '../../db/seed.ts';
const seed: SeedDef = {
  order:125,
  description:'AI：明确标记的本地规则模拟任务历史',
  run({db}) {
    const admin = db.findOne<any>('users',{username:'admin'}) ?? db.find<any>('users',{limit:1})[0];
    const cs = db.findOne<any>('users',{username:'sunli'});
    const sku = db.find<any>('skus',{limit:1})[0];
    if (!admin || !sku) return;
    const examples = [
      {user_id:admin.id,task:'listing',prompt:'模拟任务：整理已登记商品资料',result:`本地规则草稿：${sku.name}。已登记重量 ${sku.weight_g} g；尺寸 ${sku.length_cm} × ${sku.width_cm} × ${sku.height_cm} cm。请核实材质与使用限制后再发布。`},
      {user_id:admin.id,task:'review_analysis',prompt:'模拟任务：汇总现有评论',result:`本地共有 ${db.count('reviews')} 条模拟评论；低星评价 ${db.count('reviews',[{field:'rating',op:'lte',value:2}])} 条。规则分类不等于模型语义分析。`},
      ...(cs ? [{user_id:cs.id,task:'email_reply',prompt:'模拟任务：配送咨询回复草稿',result:'您好，感谢您的咨询。我们会核对模拟订单的配送状态后提供处理方案。这是本地规则草稿，没有发送邮件。'}] : []),
    ];
    for (const example of examples) db.insert('ai_runs',{...example,provider:'local_rules',model:null,status:'succeeded',duration_ms:0});
  },
};
export default seed;
