/**
 * 产品中心：分类 / 品牌 / 产品(SPU) / SKU / 新品开发 / 1688 商品配对.  Mounted at /api/catalog.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { badRequest, conflict, idParam, listQuery, notFound, ok, paged, parseBody, parseQuery, requirePerm } from '../../lib/http.ts';
import type { AppContext, AppEnv } from '../../lib/http.ts';
import type { CondList, Db } from '../../db/db.ts';
import { exportData, readUpload, sheetToRecords } from '../../core/transfer.ts';
import { maybeJson } from '../../lib/json.ts';
import { parseCsvRecords } from '../../../../shared/utils.ts';
import { parseXlsx } from '../../lib/xlsx.ts';

const routes = new Hono<AppEnv>();

// ── categories ───────────────────────────────────────────────────────────

const CATEGORY_SELECT = `SELECT c.*, p.name AS parent_name, (SELECT COUNT(*) FROM products pr WHERE pr.category_id = c.id) AS product_count FROM categories c LEFT JOIN categories p ON p.id = c.parent_id`;

routes.get('/categories', (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional(), flat: z.string().optional() }));
  const where: CondList = [];
  if (q.status) where.push({ field: 'status', value: q.status });
  if (q.keyword) where.push({ or: [{ field: 'name', op: 'like', value: `%${q.keyword}%` }, { field: 'key', op: 'like', value: `%${q.keyword}%` }] });
  type CatRow = { id: number; parent_id: number | null; children: CatRow[] } & Record<string, unknown>;
  const params:unknown[]=[];
  const clauses:string[]=[];
  if(q.status){clauses.push('c.status=?');params.push(q.status);}
  if(q.keyword){clauses.push('(c.name LIKE ? OR c.key LIKE ?)');params.push(`%${q.keyword}%`,`%${q.keyword}%`);}
  const rows = db.all<CatRow>(`${CATEGORY_SELECT}${clauses.length ? ` WHERE ${clauses.join(' AND ')}` : ''} ORDER BY c.sort, c.id`,...params).map((r) => ({ ...r, children: [] as CatRow[] }));
  if (q.flat) return ok(c, rows);
  const byParent = new Map<number | null, CatRow[]>();
  for (const r of rows) byParent.set(r.parent_id, [...(byParent.get(r.parent_id) ?? []), r]);
  const attach = (parent: number | null): CatRow[] => (byParent.get(parent) ?? []).map((r) => ({ ...r, children: attach(r.id) }));
  return ok(c, attach(null));
});

routes.get('/categories/options', (c) => ok(c, c.get('db').all("SELECT id, name, key, parent_id, commission_rate FROM categories WHERE status = 'active' ORDER BY sort, id")));

const categoryBody = z.object({ name: z.string().min(1, '请输入分类名称'), key: z.string().optional(), parent_id: z.number().nullable().optional(), sort: z.number().optional(), commission_rate: z.number().min(0).max(0.9).nullable().optional(), status: z.string().optional(), notes: z.string().optional() });

routes.post('/categories', requirePerm('supply:category:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, categoryBody);
  const parent = body.parent_id ? db.findById<{ path: string }>('categories', body.parent_id) : undefined;
  if (body.parent_id && !parent) throw badRequest('上级分类不存在');
  const row = db.insert<{ id: number }>('categories', { ...body, parent_id: body.parent_id ?? null, status: body.status ?? 'active' });
  db.update('categories', row.id, { path: parent ? `${parent.path}/${row.id}` : String(row.id) });
  return ok(c, db.get(`${CATEGORY_SELECT} WHERE c.id = ?`, row.id), 201);
});

routes.put('/categories/:id', requirePerm('supply:category:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const body = await parseBody(c, categoryBody.partial());
  const current=db.findById<{path:string;parent_id:number|null}>('categories',id);
  if(!current) throw notFound('分类不存在');
  if (body.parent_id === id) throw badRequest('上级分类不能是自己');
  if (body.parent_id) {
    const parent = db.findById<{ id: number; parent_id: number | null }>('categories', body.parent_id);
    if (!parent) throw badRequest('上级分类不存在');
    if (parent.parent_id === id) throw badRequest('不能形成循环层级');
    const seen=new Set<number>([id]);
    let ancestor:typeof parent|undefined=parent;
    while(ancestor){if(seen.has(ancestor.id)) throw badRequest('不能形成循环层级');seen.add(ancestor.id);ancestor=ancestor.parent_id?db.findById('categories',ancestor.parent_id):undefined;}
  }
  db.tx(()=>{
    db.update('categories', id, body);
    const parentId=body.parent_id===undefined?current.parent_id:body.parent_id;
    const parent=parentId?db.findById<{path:string}>('categories',parentId):undefined;
    const queue=[{id,path:parent?`${parent.path}/${id}`:String(id)}];
    while(queue.length){const next=queue.shift()!;db.update('categories',next.id,{path:next.path});for(const child of db.find<{id:number}>('categories',{where:{parent_id:next.id}}))queue.push({id:child.id,path:`${next.path}/${child.id}`});}
  });
  return ok(c, db.get(`${CATEGORY_SELECT} WHERE c.id = ?`, id));
});

routes.delete('/categories/:id', requirePerm('supply:category:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (db.count('categories', { parent_id: id })) throw conflict('请先删除子分类');
  if (db.count('products', { category_id: id })) throw conflict('该分类下仍有产品');
  db.delete('categories', id);
  return ok(c, null);
});

// ── brands ───────────────────────────────────────────────────────────────

routes.get('/brands', (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional() }));
  const where: CondList = [];
  if (q.status) where.push({ field: 'status', value: q.status });
  if (q.keyword) where.push({ field: 'name', op: 'like', value: `%${q.keyword}%` });
  const rows = db.find('brands', { where, orderBy: ['id'] });
  return ok(c, rows.map((b) => ({ ...b, product_count: db.count('products', { brand_id: b.id }) })));
});

routes.get('/brands/options', (c) => ok(c, c.get('db').all("SELECT id, name, name_en FROM brands WHERE status = 'active' ORDER BY id")));

routes.post('/brands', requirePerm('supply:category:write'), async (c) => ok(c, c.get('db').insert('brands', await parseBody(c, z.object({ name: z.string().min(1), name_en: z.string().optional(), logo: z.string().optional(), website: z.string().optional(), status: z.string().optional(), notes: z.string().optional() }))), 201));

routes.put('/brands/:id', requirePerm('supply:category:write'), async (c) => ok(c, c.get('db').update('brands', idParam(c), await parseBody(c, z.object({ name: z.string().optional(), name_en: z.string().optional(), logo: z.string().optional(), website: z.string().optional(), status: z.string().optional(), notes: z.string().optional() })))));

routes.delete('/brands/:id', requirePerm('supply:category:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (db.count('products', { brand_id: id })) throw conflict('该品牌下仍有产品');
  db.delete('brands', id);
  return ok(c, null);
});

// ── products (SPU) ───────────────────────────────────────────────────────

const PRODUCT_SELECT = `SELECT p.*, c.name AS category_name, c.key AS category_key, b.name AS brand_name, u.name AS developer_name, o.name AS owner_name,
  (SELECT COUNT(*) FROM skus s WHERE s.product_id = p.id) AS sku_count,
  (SELECT COUNT(*) FROM listings l JOIN skus s2 ON s2.id = l.sku_id WHERE s2.product_id = p.id) AS listing_count
  FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN users u ON u.id = p.developer_id LEFT JOIN users o ON o.id = p.owner_id`;

const productQuery = z.object({ keyword: z.string().optional(), category_id: z.coerce.number().optional(), brand_id: z.coerce.number().optional(), status: z.string().optional(), developer_id: z.coerce.number().optional(), tag: z.string().optional(), is_combo: z.string().optional() });

function productWhere(c: AppContext): { sql: string; params: unknown[] } {
  const q = parseQuery(c, productQuery);
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(p.name LIKE ? OR p.name_en LIKE ? OR p.spu LIKE ? OR EXISTS (SELECT 1 FROM skus s WHERE s.product_id = p.id AND s.sku LIKE ?))'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.category_id) parts.push('p.category_id = ?'), params.push(q.category_id);
  if (q.brand_id) parts.push('p.brand_id = ?'), params.push(q.brand_id);
  if (q.status) parts.push('p.status = ?'), params.push(q.status);
  if (q.developer_id) parts.push('p.developer_id = ?'), params.push(q.developer_id);
  if (q.tag) parts.push("p.tag_ids LIKE ?"), params.push(`%${q.tag}%`);
  if (q.is_combo) parts.push('p.is_combo = ?'), params.push(q.is_combo === '1' ? 1 : 0);
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

routes.get('/products', requirePerm('supply:product:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const where = productWhere(c);
  if (c.req.query('export')) {
    const rows = db.all(`SELECT p.spu, p.name, p.name_en, c.name AS category_name, b.name AS brand_name, p.status, p.cost_price, u.name AS developer_name, p.launch_date FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN users u ON u.id = p.developer_id${where.sql} ORDER BY p.id`, ...where.params);
    return exportData(c, { filename: 'products', columns: ['spu', 'name', 'name_en', 'category_name', 'brand_name', 'status', 'cost_price', 'developer_name', 'launch_date'], labels: ['SPU', '名称', '英文名', '分类', '品牌', '状态', '成本价(CNY)', '开发人', '上架日期'], rows });
  }
  const allowed = new Set(['id', 'spu', 'name', 'status', 'cost_price', 'launch_date', 'created_at']);
  const order = sort.filter((s) => allowed.has(s.replace(/^-/, ''))).map((s) => `p.${s.replace(/^-/, '')} ${s.startsWith('-') ? 'DESC' : 'ASC'}`);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM products p${where.sql}`, ...where.params)!.n;
  const items = db.all(`${PRODUCT_SELECT}${where.sql} ORDER BY ${order.length ? order.join(', ') : 'p.id'} LIMIT ? OFFSET ?`, ...where.params, pageSize, (page - 1) * pageSize).map((p) => ({ ...p, tag_ids: maybeJson(p.tag_ids, []), images: maybeJson(p.images, []) }));
  return paged(c, { items, total, page, pageSize }, { summary: productSummary(db) });
});

function productSummary(db: Db) {
  const rows = db.all<{ status: string; n: number; cost: number }>('SELECT status, COUNT(*) AS n, SUM(cost_price) AS cost FROM products GROUP BY status');
  return { total: rows.reduce((a, r) => a + r.n, 0), by_status: Object.fromEntries(rows.map((r) => [r.status, r.n])) };
}

routes.get('/products/options', (c) => ok(c, c.get('db').all("SELECT id, spu, name, name_en, category_id, status FROM products WHERE status <> 'archived' ORDER BY spu")));

routes.get('/products/:id', requirePerm('supply:product:read'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const row = db.get(`${PRODUCT_SELECT} WHERE p.id = ?`, id);
  if (!row) throw notFound('产品不存在');
  const skus = db.all('SELECT s.*, (SELECT COUNT(*) FROM listings l WHERE l.sku_id = s.id) AS listing_count FROM skus s WHERE s.product_id = ? ORDER BY s.id', id);
  return ok(c, { ...row, tag_ids: maybeJson(row.tag_ids, []), images: maybeJson(row.images, []), skus: skus.map((s) => ({ ...s, attributes: maybeJson(s.attributes, {}), combo_items: maybeJson(s.combo_items, []) })) });
});

const productBody = z.object({
  spu: z.string().regex(/^[A-Za-z0-9_-]{2,32}$/, 'SPU 编码 2-32 位字母数字'), // eslint-disable-line no-useless-escape
  name: z.string().min(1, '请输入产品名称'),
  name_en: z.string().optional(),
  category_id: z.number().nullable().optional(),
  brand_id: z.number().nullable().optional(),
  developer_id: z.number().nullable().optional(),
  owner_id: z.number().nullable().optional(),
  status: z.enum(['development', 'active', 'archived']).optional(),
  cost_price: z.number().min(0).optional(),
  tag_ids: z.array(z.number()).optional(),
  images: z.array(z.string()).optional(),
  main_image: z.string().optional(),
  description: z.string().optional(),
  origin_country: z.string().optional(),
  hs_code: z.string().optional(),
  declared_value: z.number().nullable().optional(),
  is_combo: z.boolean().optional(),
  launch_date: z.string().optional(),
  notes: z.string().optional(),
});

routes.post('/products', requirePerm('supply:product:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, productBody);
  const { tag_ids, images, ...rest } = body;
  const row = db.insert<{ id: number }>('products', { ...rest, tag_ids: tag_ids ?? [], images: images ?? [], category_id: rest.category_id ?? null, brand_id: rest.brand_id ?? null, developer_id: rest.developer_id ?? null, owner_id: rest.owner_id ?? null, status: rest.status ?? 'development', main_image: rest.main_image ?? images?.[0] ?? null });
  return ok(c, db.get(`${PRODUCT_SELECT} WHERE p.id = ?`, row.id), 201);
});

routes.put('/products/:id', requirePerm('supply:product:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (!db.findById('products', id)) throw notFound('产品不存在');
  const body = await parseBody(c, productBody.partial());
  if (body.cost_price !== undefined) db.run('UPDATE skus SET unit_cost = ? WHERE product_id = ? AND unit_cost = 0', body.cost_price, id);
  db.update('products', id, body);
  return ok(c, db.get(`${PRODUCT_SELECT} WHERE p.id = ?`, id));
});

routes.delete('/products/:id', requirePerm('supply:product:delete'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (!db.findById('products', id)) throw notFound('产品不存在');
  if (db.get('SELECT 1 FROM listings l JOIN skus s ON s.id = l.sku_id WHERE s.product_id = ? LIMIT 1', id)) throw conflict('该产品的 SKU 已关联 Listing，不能删除');
  for(const sku of db.find<{id:number}>('skus',{where:{product_id:id}})) assertSkuRemovable(db,sku.id);
  db.tx(()=>{
    db.run('UPDATE product_developments SET sku_id = NULL WHERE sku_id IN (SELECT id FROM skus WHERE product_id = ?)', id);
    db.run('DELETE FROM skus WHERE product_id = ?', id);
    db.delete('products', id);
  });
  return ok(c, null);
});

// ── SKUs ─────────────────────────────────────────────────────────────────

const SKU_BASE = `FROM skus s JOIN products p ON p.id = s.product_id LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id`;
/** listings / suppliers live in other modules – join them only when those modules are loaded */
function skuSelect(db: AppEnv['Variables']['db']): string {
  const listingCount = db.has('listings') ? '(SELECT COUNT(*) FROM listings l WHERE l.sku_id = s.id) AS listing_count' : '0 AS listing_count';
  const supplier = db.has('suppliers') ? '(SELECT name FROM suppliers sp WHERE sp.id = s.supplier_id) AS supplier_name' : 'NULL AS supplier_name';
  return `SELECT s.*, p.name AS product_name, p.name_en AS product_name_en, c.name AS category_name, c.key AS category_key, b.name AS brand_name, ${listingCount}, ${supplier} ${SKU_BASE}`;
}

const skuQuery = z.object({ keyword: z.string().optional(), product_id: z.coerce.number().optional(), spu: z.string().optional(), category_id: z.coerce.number().optional(), status: z.string().optional(), is_combo: z.string().optional(), supplier_id: z.coerce.number().optional() });

function skuWhere(c: AppContext): { sql: string; params: unknown[] } {
  const q = parseQuery(c, skuQuery);
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.keyword) parts.push('(s.sku LIKE ? OR s.name LIKE ? OR s.barcode LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  if (q.product_id) parts.push('s.product_id = ?'), params.push(q.product_id);
  if (q.spu) parts.push('s.spu = ?'), params.push(q.spu);
  if (q.category_id) parts.push('p.category_id = ?'), params.push(q.category_id);
  if (q.status) parts.push('s.status = ?'), params.push(q.status);
  if (q.supplier_id) parts.push('s.supplier_id = ?'), params.push(q.supplier_id);
  if (q.is_combo) parts.push('s.is_combo = ?'), params.push(q.is_combo === '1' ? 1 : 0);
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

/** normalise raw SKU rows (JSON text → objects, 0/1 → boolean) */
function skuOut(row: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!row) return row;
  return { ...row, attributes: maybeJson(row.attributes, {}), combo_items: maybeJson(row.combo_items, []), is_combo: !!row.is_combo };
}

const SKU_EXPORT = { columns: ['sku', 'spu', 'name', 'attributes_text', 'category_name', 'brand_name', 'unit_cost', 'weight_g', 'length_cm', 'width_cm', 'height_cm', 'lead_time_days', 'safety_stock_days', 'target_cover_days', 'status'], labels: ['SKU', 'SPU', '名称', '规格', '分类', '品牌', '采购成本(CNY)', '重量(g)', '长(cm)', '宽(cm)', '高(cm)', '采购周期(天)', '安全库存天数', '目标备货天数', '状态'] };

routes.get('/skus', requirePerm('supply:product:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['id'] });
  const where = skuWhere(c);
  const decorate = (r: Record<string, unknown>) => {
    const attrs = maybeJson<Record<string, string>>(r.attributes, {});
    return { ...r, attributes: attrs, attributes_text: Object.entries(attrs).map(([k, v]) => `${k}: ${v}`).join(' / '), combo_items: maybeJson(r.combo_items, []) };
  };
  if (c.req.query('export')) {
    const rows = db.all(`${skuSelect(db)}${where.sql} ORDER BY s.id`, ...where.params).map(decorate);
    return exportData(c, { filename: 'skus', ...SKU_EXPORT, rows });
  }
  const allowed = new Set(['id', 'sku', 'name', 'unit_cost', 'status', 'created_at']);
  const order = sort.filter((s) => allowed.has(s.replace(/^-/, ''))).map((s) => `s.${s.replace(/^-/, '')} ${s.startsWith('-') ? 'DESC' : 'ASC'}`);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM skus s JOIN products p ON p.id = s.product_id${where.sql}`, ...where.params)!.n;
  const items = db.all(`${skuSelect(db)}${where.sql} ORDER BY ${order.length ? order.join(', ') : 's.id'} LIMIT ? OFFSET ?`, ...where.params, pageSize, (page - 1) * pageSize).map(decorate);
  return paged(c, { items, total, page, pageSize }, { summary: { total: db.count('skus'), active: db.count('skus', { status: 'active' }), combo: db.count('skus', { is_combo: true }), avg_cost: db.get<{ v: number }>('SELECT AVG(unit_cost) AS v FROM skus')?.v ?? 0 } });
});

routes.get('/skus/options', (c) => {
  const db = c.get('db');
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), limit: z.coerce.number().optional() }));
  const limit = Math.min(q.limit ?? 300, 1000);
  const rows = q.keyword ? db.all(`${skuSelect(db)} WHERE s.sku LIKE ? OR s.name LIKE ? ORDER BY s.id LIMIT ?`, `%${q.keyword}%`, `%${q.keyword}%`, limit) : db.all(`${skuSelect(db)} ORDER BY s.id LIMIT ?`, limit);
  return ok(c, rows.map((s) => ({ id: s.id, sku: s.sku, name: s.name, spu: s.spu, product_id: s.product_id, attributes: maybeJson(s.attributes, {}), unit_cost: s.unit_cost, weight_g: s.weight_g, is_combo: !!s.is_combo, status: s.status, category_key: s.category_key })));
});

routes.get('/skus/:id', requirePerm('supply:product:read'), (c) => {
  const db = c.get('db');
  const row = db.get(`${skuSelect(db)} WHERE s.id = ?`, idParam(c));
  if (!row) throw notFound('SKU 不存在');
  const combos = maybeJson<Array<{ sku_id: number; qty: number }>>(row.combo_items, []).map((ci) => ({ ...ci, sku: db.get<{ sku: string }>('SELECT sku FROM skus WHERE id = ?', ci.sku_id)?.sku }));
  return ok(c, { ...row, attributes: maybeJson(row.attributes, {}), combo_items: combos });
});

const skuBody = z.object({
  sku: z.string().regex(/^[A-Za-z0-9_-]{2,40}$/, 'SKU 编码 2-40 位字母数字 _ -'),
  spu: z.string().min(1),
  product_id: z.number(),
  name: z.string().min(1, '请输入 SKU 名称'),
  attributes: z.record(z.string(), z.string()).optional(),
  barcode: z.string().optional(),
  weight_g: z.number().min(0).default(0),
  length_cm: z.number().min(0).default(0),
  width_cm: z.number().min(0).default(0),
  height_cm: z.number().min(0).default(0),
  unit_cost: z.number().min(0).default(0),
  first_leg_cost: z.number().min(0).default(0),
  other_cost: z.number().min(0).default(0),
  status: z.enum(['active', 'inactive', 'discontinued']).optional(),
  is_combo: z.boolean().optional(),
  combo_items: z.array(z.object({ sku_id: z.number(), qty: z.number().positive() })).optional(),
  min_order_qty: z.number().int().min(1).default(1),
  order_multiple: z.number().int().min(1).default(1),
  lead_time_days: z.number().int().min(0).default(15),
  safety_stock_days: z.number().int().min(0).default(15),
  target_cover_days: z.number().int().min(0).default(45),
  supplier_id: z.number().nullable().optional(),
  notes: z.string().optional(),
});

routes.post('/skus', requirePerm('supply:product:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, skuBody);
  const product = db.findById<{ spu: string }>('products', body.product_id);
  if (!product) throw badRequest('产品不存在');
  if (product.spu !== body.spu) body.spu = product.spu;
  const row = db.insert<{ id: number }>('skus', { ...body, is_combo: body.is_combo ?? !!body.combo_items?.length, combo_items: body.combo_items ?? [], supplier_id: body.supplier_id ?? null, status: body.status ?? 'active' });
  return ok(c, skuOut(db.get(`${skuSelect(db)} WHERE s.id = ?`, row.id)), 201);
});

routes.put('/skus/:id', requirePerm('supply:product:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (!db.findById('skus', id)) throw notFound('SKU 不存在');
  const body = await parseBody(c, skuBody.partial());
  if(body.product_id!==undefined){const product=db.findById<{spu:string}>('products',body.product_id);if(!product) throw badRequest('产品不存在');body.spu=product.spu;}
  else if(body.spu!==undefined){const row=db.findById<{product_id:number}>('skus',id)!;body.spu=db.findById<{spu:string}>('products',row.product_id)!.spu;}
  if (body.combo_items?.some((ci) => ci.sku_id === id)) throw badRequest('组合商品不能包含自身');
  if(body.combo_items?.some(ci=>!db.findById('skus',ci.sku_id))) throw badRequest('组合明细商品不存在');
  db.update('skus', id, body);
  return ok(c, skuOut(db.get(`${skuSelect(db)} WHERE s.id = ?`, id)));
});

/** 补货参数（安全库存天数 / 目标备货天数 / 采购周期）单独维护 */
routes.put('/skus/:id/replenish-settings', requirePerm('supply:product:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ lead_time_days: z.number().int().min(0).optional(), safety_stock_days: z.number().int().min(0).optional(), target_cover_days: z.number().int().min(0).optional(), min_order_qty: z.number().int().min(1).optional(), order_multiple: z.number().int().min(1).optional() }));
  return ok(c, db.update('skus', idParam(c), body));
});

function assertSkuRemovable(db:AppEnv['Variables']['db'],id:number){
  for(const table of ['listings','order_items','stock','stock_movements','purchase_order_items','fba_shipment_items','supplier_links']) if(db.has(table)&&db.count(table,{sku_id:id})) throw conflict('该 SKU 已关联库存或业务记录，请改为停用');
  if(db.get("SELECT skus.id FROM skus, json_each(skus.combo_items) part WHERE json_extract(part.value,'$.sku_id')=? LIMIT 1",id)) throw conflict('该 SKU 已被组合商品使用，请改为停用');
}
routes.delete('/skus/:id', requirePerm('supply:product:write'), (c) => {
  const db = c.get('db');
  const id = idParam(c);
  if (!db.findById('skus', id)) throw notFound('SKU 不存在');
  assertSkuRemovable(db,id);
  db.delete('skus', id);
  return ok(c, null);
});

/** CSV/XLSX import: columns SKU, SPU, 名称, 采购成本(CNY), 重量(g), 长(cm), 宽(cm), 高(cm) (Chinese or English headers). */
routes.post('/skus/import', requirePerm('supply:product:write'), async (c) => {
  const db = c.get('db');
  const upload = await readUpload(c);
  const isXlsx = /\.(xlsx|xls)$/i.test(upload.filename) || upload.mime.includes('sheet');
  const records = isXlsx ? sheetToRecords(parseXlsx(upload.bytes)) : parseCsvRecords(upload.text);
  let success = 0;
  const errors: string[] = [];
  db.tx(() => {
    records.forEach((r, i) => {
      const line = i + 2;
      const sku = pick(r, 'sku', 'SKU');
      const spu = pick(r, 'spu', 'SPU');
      const name = pick(r, 'name', '名称');
      const product = spu ? db.get<{ id: number }>('SELECT id FROM products WHERE spu = ?', spu) : undefined;
      if (!sku || !product || !name) return errors.push(`第 ${line} 行：SKU/SPU/名称缺失或 SPU 不存在`);
      if (db.get('SELECT 1 FROM skus WHERE sku = ?', sku)) return errors.push(`第 ${line} 行：SKU ${sku} 已存在`);
      db.insert('skus', { sku, spu, product_id: product.id, name, unit_cost: Number(pick(r, 'unit_cost', '采购成本(CNY)') || 0), weight_g: Number(pick(r, 'weight_g', '重量(g)') || 0), length_cm: Number(pick(r, 'length_cm', '长(cm)') || 0), width_cm: Number(pick(r, 'width_cm', '宽(cm)') || 0), height_cm: Number(pick(r, 'height_cm', '高(cm)') || 0) });
      success++;
    });
  });
  db.insert('import_jobs', { type: 'skus', filename: upload.filename, status: 'done', total: records.length, success, failed: errors.length, errors, created_by: c.get('user').id, finished_at: new Date().toISOString() });
  return ok(c, { total: records.length, success, failed: errors.length, errors: errors.slice(0, 50) });
});

function pick(r: Record<string, string>, ...keys: string[]): string {
  for (const k of keys) if (r[k] !== undefined) return r[k]!;
  return '';
}

// ── product development (新品开发) ───────────────────────────────────────

const DEV_STATUSES = ['idea', 'research', 'sample', 'pricing', 'launch', 'archived'] as const;

routes.get('/developments', requirePerm('supply:product_dev:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ status: z.string().optional(), owner_id: z.coerce.number().optional(), priority: z.string().optional(), keyword: z.string().optional() }));
  const where: CondList = [];
  if (q.status) where.push({ field: 'status', value: q.status });
  if (q.owner_id) where.push({ field: 'owner_id', value: q.owner_id });
  if (q.priority) where.push({ field: 'priority', value: q.priority });
  if (q.keyword) where.push({ or: [{ field: 'title', op: 'like', value: `%${q.keyword}%` }, { field: 'notes', op: 'like', value: `%${q.keyword}%` }] });
  const result = db.paginate('product_developments', page, pageSize, { where, orderBy: sort });
  const items = result.items.map((d) => {
    const owner = d.owner_id ? db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', d.owner_id) : undefined;
    const category = d.category_id ? db.get<{ name: string }>('SELECT name FROM categories WHERE id = ?', d.category_id) : undefined;
    return { ...d, owner_name: owner?.name, category_name: category?.name, target_marketplaces: maybeJson(d.target_marketplaces, []), competitor_asins: maybeJson(d.competitor_asins, []), milestones: maybeJson(d.milestones, []) };
  });
  const pipeline = db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM product_developments GROUP BY status');
  return paged(c, { ...result, items }, { pipeline, statuses: DEV_STATUSES });
});

routes.post('/developments', requirePerm('supply:product_dev:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ title: z.string().min(1, '请输入项目名称'), status: z.enum(DEV_STATUSES).optional(), priority: z.enum(['low', 'medium', 'high']).optional(), owner_id: z.number().nullable().optional(), category_id: z.number().nullable().optional(), target_marketplaces: z.array(z.string()).optional(), target_price: z.number().nullable().optional(), estimated_cost: z.number().nullable().optional(), expected_margin: z.number().nullable().optional(), expected_monthly_units: z.number().nullable().optional(), launch_date: z.string().nullable().optional(), source_url: z.string().optional(), competitor_asins: z.array(z.string()).optional(), milestones: z.array(z.record(z.string(), z.unknown())).optional(), score: z.number().nullable().optional(), notes: z.string().optional() }));
  return ok(c, db.insert('product_developments', { ...body, status: body.status ?? 'idea', priority: body.priority ?? 'medium' }), 201);
});

routes.put('/developments/:id', requirePerm('supply:product_dev:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const body = await parseBody(c, z.object({ title: z.string().optional(), status: z.enum(DEV_STATUSES).optional(), priority: z.enum(['low', 'medium', 'high']).optional(), owner_id: z.number().nullable().optional(), category_id: z.number().nullable().optional(), target_marketplaces: z.array(z.string()).optional(), target_price: z.number().nullable().optional(), estimated_cost: z.number().nullable().optional(), expected_margin: z.number().nullable().optional(), expected_monthly_units: z.number().nullable().optional(), launch_date: z.string().nullable().optional(), source_url: z.string().optional(), competitor_asins: z.array(z.string()).optional(), milestones: z.array(z.record(z.string(), z.unknown())).optional(), score: z.number().nullable().optional(), notes: z.string().optional(), sku_id: z.number().nullable().optional() }));
  return ok(c, db.update('product_developments', id, body));
});

/** Move a project to the next (or a given) stage; `launch` can create the SPU + first SKU in one go. */
routes.post('/developments/:id/transition', requirePerm('supply:product_dev:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const dev = db.findById<{ status: string; title: string; category_id: number | null; estimated_cost: number | null; owner_id: number | null; target_marketplaces: unknown }>('product_developments', id);
  if (!dev) throw notFound('项目不存在');
  const body = await parseBody(c, z.object({ status: z.enum(DEV_STATUSES).optional(), createProduct: z.boolean().optional() }));
  const idx = DEV_STATUSES.indexOf(dev.status as (typeof DEV_STATUSES)[number]);
  // creating the product keeps the current stage unless a status was given explicitly
  const next = body.status ?? (body.createProduct ? dev.status : DEV_STATUSES[Math.min(idx + 1, DEV_STATUSES.length - 1)]!);
  let sku_id: number | null = null;
  if (body.createProduct && !db.get('SELECT 1 FROM products WHERE name = ?', dev.title)) {
    const spu = `NEW-${Date.now().toString(36).toUpperCase()}`;
    const product = db.insert<{ id: number }>('products', { spu, name: dev.title, category_id: dev.category_id, developer_id: dev.owner_id, owner_id: dev.owner_id, status: 'development', cost_price: dev.estimated_cost ?? 0 });
    const sku = db.insert<{ id: number }>('skus', { sku: `${spu}-01`, spu, product_id: product.id, name: dev.title, unit_cost: dev.estimated_cost ?? 0 });
    sku_id = sku.id;
  }
  db.update('product_developments', id, { status: next, sku_id });
  return ok(c, db.findById('product_developments', id));
});

// ── supplier links (1688 商品配对) ───────────────────────────────────────

/** suppliers belong to the purchase module – join only when it is loaded */
function linkSelect(db: AppEnv['Variables']['db']): string {
  const supplier = db.has('suppliers') ? 'sp.name AS supplier_name' : 'NULL AS supplier_name';
  return `SELECT l.*, s.sku, s.name AS sku_name, s.unit_cost, ${supplier} FROM supplier_links l JOIN skus s ON s.id = l.sku_id ${db.has('suppliers') ? 'LEFT JOIN suppliers sp ON sp.id = l.supplier_id' : ''}`;
}

routes.get('/supplier-links', requirePerm('supply:alibaba_match:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ sku_id: z.coerce.number().optional(), supplier_id: z.coerce.number().optional(), source: z.string().optional(), status: z.string().optional(), keyword: z.string().optional() }));
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.sku_id) parts.push('l.sku_id = ?'), params.push(q.sku_id);
  if (q.supplier_id) parts.push('l.supplier_id = ?'), params.push(q.supplier_id);
  if (q.source) parts.push('l.source = ?'), params.push(q.source);
  if (q.status) parts.push('l.status = ?'), params.push(q.status);
  if (q.keyword) parts.push('(s.sku LIKE ? OR s.name LIKE ? OR l.external_title LIKE ?)'), params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM supplier_links l JOIN skus s ON s.id = l.sku_id${where}`, ...params)!.n;
  const items = db.all(`${linkSelect(db)}${where} ORDER BY l.is_primary DESC, l.id DESC LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize);
  const unmatched = db.all<{ id: number; sku: string; name: string }>('SELECT s.id, s.sku, s.name FROM skus s WHERE NOT EXISTS (SELECT 1 FROM supplier_links l WHERE l.sku_id = s.id AND l.status = ?) ORDER BY s.id', 'active');
  return paged(c, { items, total, page, pageSize }, { unmatched, summary: { matched: db.count('skus') - unmatched.length, unmatched: unmatched.length } });
});

routes.post('/supplier-links', requirePerm('supply:alibaba_match:write'), async (c) => {
  const db = c.get('db');
  const body = await parseBody(c, z.object({ sku_id: z.number(), supplier_id: z.number().nullable().optional(), source: z.enum(['1688', 'taobao', 'factory', 'manual']).default('1688'), external_id: z.string().optional(), external_url: z.string().optional(), external_title: z.string().optional(), external_image: z.string().optional(), price: z.number().min(0).default(0), currency: z.string().default('CNY'), moq: z.number().int().min(1).default(1), is_primary: z.boolean().default(true), status: z.string().optional() }));
  if (!db.findById('skus', body.sku_id)) throw badRequest('SKU 不存在');
  if (body.is_primary) db.run('UPDATE supplier_links SET is_primary = 0 WHERE sku_id = ?', body.sku_id);
  const row = db.insert<{ id: number }>('supplier_links', { ...body, supplier_id: body.supplier_id ?? null, status: body.status ?? 'active', last_synced_at: new Date().toISOString() });
  if (body.is_primary && body.price > 0) db.run('UPDATE skus SET unit_cost = ?, supplier_id = ? WHERE id = ?', body.price, body.supplier_id ?? null, body.sku_id);
  return ok(c, db.get(`${linkSelect(db)} WHERE l.id = ?`, row.id), 201);
});

routes.put('/supplier-links/:id', requirePerm('supply:alibaba_match:write'), async (c) => {
  const db = c.get('db');
  const id = idParam(c);
  const body = await parseBody(c, z.object({ supplier_id: z.number().nullable().optional(), source: z.string().optional(), external_id: z.string().optional(), external_url: z.string().optional(), external_title: z.string().optional(), external_image: z.string().optional(), price: z.number().optional(), currency: z.string().optional(), moq: z.number().optional(), is_primary: z.boolean().optional(), status: z.string().optional() }));
  const existing = db.findById<{ sku_id: number }>('supplier_links', id);
  if (!existing) throw notFound('配对记录不存在');
  if (body.is_primary) db.run('UPDATE supplier_links SET is_primary = 0 WHERE sku_id = ?', existing.sku_id);
  db.update('supplier_links', id, { ...body, ...(body.price !== undefined ? { last_synced_at: new Date().toISOString() } : {}) });
  return ok(c, db.get(`${linkSelect(db)} WHERE l.id = ?`, id));
});

routes.delete('/supplier-links/:id', requirePerm('supply:alibaba_match:write'), (c) => {
  c.get('db').delete('supplier_links', idParam(c));
  return ok(c, null);
});

/** 模拟从 1688 同步最新价格：价格在 ±6% 内波动，并同步到主配对的 SKU 采购价。 */
routes.post('/supplier-links/sync', requirePerm('supply:alibaba_match:write'), (c) => {
  const db = c.get('db');
  const links = db.all<{ id: number; sku_id: number; price: number; is_primary: boolean; supplier_id: number | null; currency: string }>("SELECT id, sku_id, price, is_primary, supplier_id, currency FROM supplier_links WHERE status = 'active'");
  let changed = 0;
  db.tx(() => {
    for (const l of links) {
      const drift = 1 + (Math.random() - 0.5) * 0.12;
      const price = Math.round(l.price * drift * 100) / 100;
      if (Math.abs(price - l.price) > 0.001) {
        changed++;
        db.update('supplier_links', l.id, { price, last_synced_at: new Date().toISOString() });
        if (l.is_primary) db.run('UPDATE skus SET unit_cost = ? WHERE id = ?', price, l.sku_id);
      }
    }
  });
  return ok(c, { synced: links.length, changed });
});

export default routes;
export const label = '产品中心';
export const description = '分类、品牌、产品、SKU、新品开发与 1688 商品配对';

