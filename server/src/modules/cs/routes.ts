import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../lib/http.ts';
import {
  ok,
  parseBody,
  requirePerm,
  idParam,
  badRequest,
  parse,
} from '../../lib/http.ts';
import {
  resource,
  requireRow,
  checkStore,
  allowedStores,
  dateField,
} from '../../lib/resource.ts';
import { readUpload, uploadedRecords } from '../../core/transfer.ts';
import { nextNo } from '../../db/seed.ts';
import { postMovement } from '../inventory/stock.ts';
const routes = new Hono<AppEnv>();
export function classifyReview(text: string, rating: number) {
  const categories: Record<string, RegExp> = {
    quality: /quality|broken|defect|质量|破损|坏/i,
    delivery: /delivery|shipping|late|物流|慢|配送/i,
    size: /size|fit|small|large|尺寸|大小/i,
    price: /price|expensive|value|价格|贵/i,
    service: /service|support|客服|服务/i,
  };
  return {
    sentiment: rating <= 2 ? 'negative' : rating >= 4 ? 'positive' : 'neutral',
    topics: Object.entries(categories)
      .filter(([, re]) => re.test(text))
      .map(([k]) => k),
    method: '规则分类，未调用模型',
  };
}
resource(routes, {
  path: '/messages',
  table: 'cs_messages',
  perm: 'cs:message',
  storeScoped: true,
  search: ['subject', 'body', 'buyer_email'],
  filters: ['status', 'direction', 'thread_id'],
  readOnly: true,
  body: z.object({
    subject: z.string(),
    body: z.string(),
    buyer_email: z.string(),
    direction: z.string(),
    status: z.string(),
    mode: z.string(),
  }),
});
routes.post(
  '/messages/:id/reply',
  requirePerm('cs:message:write'),
  async (c) => {
    const db = c.get('db');
    const r = requireRow(db, 'cs_messages', idParam(c));
    checkStore(c, r.store_id);
    const b = await parseBody(
      c,
      z.object({ body: z.string().min(1).max(10000) }),
    );
    const at = new Date().toISOString();
    return ok(
      c,
      db.tx(() => {
        const reply = db.insert('cs_messages', {
          store_id: r.store_id,
          order_id: r.order_id,
          thread_id: r.thread_id,
          direction: 'outbound',
          subject: `Re: ${r.subject}`,
          body: b.body,
          buyer_email: r.buyer_email,
          status: 'sent',
          sent_at: at,
          reply_to: r.id,
          created_by: c.get('user').id,
          mode: 'demo',
        });
        db.update('cs_messages', r.id, { status: 'replied', replied_at: at });
        return reply;
      }),
      201,
    );
  },
);
routes.post('/messages/:id/read', requirePerm('cs:message:write'), (c) => {
  const db = c.get('db');
  const r = requireRow(db, 'cs_messages', idParam(c));
  checkStore(c, r.store_id);
  return ok(
    c,
    db.update('cs_messages', r.id, {
      status: r.status === 'unread' ? 'read' : r.status,
    }),
  );
});
routes.post('/messages/import', requirePerm('cs:message:write'), async (c) => {
  const rows = uploadedRecords(await readUpload(c));
  if (!rows.length) throw badRequest('导入文件没有邮件，请添加主题、正文和买家邮箱后重试');
  const storeId = Number(c.req.query('store_id'));
  checkStore(c, storeId);
  requireRow(c.get('db'), 'stores', storeId);
  const valid = rows.map((r) =>
    parse(
      z.object({
        subject: z.string().min(1),
        body: z.string().min(1),
        buyer_email: z.string().email(),
      }),
      r,
    ),
  );
  const imported = c.get('db').insertMany(
      'cs_messages',
      valid.map((r, i) => ({
        ...r,
        store_id: storeId,
        thread_id: `IM-${Date.now()}-${i}`,
        mode: 'demo',
      })),
    );
  return ok(c, { imported, total: valid.length, success: imported, failed: 0, errors: [] });
});
resource(routes, {
  path: '/care-rules',
  table: 'care_rules',
  perm: 'cs:care_email',
  storeScoped: true,
  search: ['name'],
  body: z.object({
    store_id: z.number(),
    name: z.string().min(1),
    delay_days: z.number().int().min(0).default(3),
    subject: z.string().min(1),
    body: z.string().min(1),
    enabled: z.boolean().default(true),
  }),
});
routes.post('/care-rules/:id/run', requirePerm('cs:care_email:write'), (c) => {
  const db = c.get('db');
  const r = requireRow(db, 'care_rules', idParam(c));
  checkStore(c, r.store_id);
  if (!r.enabled) throw badRequest('规则已停用');
  const until = new Date(Date.now() - r.delay_days * 86400000).toISOString();
  const orders = db.all<any>(
    "SELECT * FROM orders o WHERE store_id=? AND status='shipped' AND shipped_at<=? AND buyer_email IS NOT NULL AND NOT EXISTS(SELECT 1 FROM care_deliveries x WHERE x.rule_id=? AND x.order_id=o.id) LIMIT 100",
    r.store_id,
    until,
    r.id,
  );
  let n = 0;
  db.tx(() => {
    for (const order of orders) {
      const render = (s: string) =>
        s
          .replaceAll('{{order_no}}', order.order_no)
          .replaceAll('{{buyer_name}}', order.buyer_name ?? 'Customer');
      const msg = db.insert<any>('cs_messages', {
        store_id: r.store_id,
        order_id: order.id,
        thread_id: `CARE-${r.id}-${order.id}`,
        direction: 'outbound',
        subject: render(r.subject),
        body: render(r.body),
        buyer_email: order.buyer_email,
        status: 'sent',
        sent_at: new Date().toISOString(),
        mode: 'demo',
      });
      db.insert('care_deliveries', {
        rule_id: r.id,
        order_id: order.id,
        message_id: msg.id,
      });
      n++;
    }
  });
  return ok(c, {
    created: n,
    mode: 'demo',
    note: '只在本地创建演示邮件，没有向真实买家发送。',
  });
});
routes.get('/email-stats', requirePerm('cs:email_stat:read'), (c) => {
  const db = c.get('db');
  const ids = allowedStores(c);
  const storeId = Number(c.req.query('store_id')) || undefined;
  if (storeId) checkStore(c, storeId);
  const rows = db.find<any>('cs_messages', {
    where: [
      ...(ids ? [{ field: 'store_id', op: 'in' as const, value: ids }] : []),
      ...(storeId ? [{ field: 'store_id', value: storeId }] : []),
    ],
  });
  const inbound = rows.filter((r) => r.direction === 'inbound');
  const replied = inbound.filter((r) => r.replied_at);
  return ok(c, {
    items: [
      {
        id: 1,
        inbound: inbound.length,
        outbound: rows.length - inbound.length,
        unread: rows.filter((r) => r.status === 'unread').length,
        replied: replied.length,
        reply_rate: inbound.length ? replied.length / inbound.length : 0,
        average_reply_hours: replied.length
          ? replied.reduce(
              (a, r) =>
                a +
                Math.max(
                  0,
                  (Date.parse(r.replied_at) - Date.parse(r.created_at)) /
                    3600000,
                ),
              0,
            ) / replied.length
          : 0,
      },
    ],
    total: 1,
  });
});
resource(routes, {
  path: '/reviews',
  table: 'reviews',
  perm: 'cs:review',
  storeScoped: true,
  search: ['asin', 'title', 'content'],
  filters: ['status', 'sentiment'],
  body: z.object({
    store_id: z.number(),
    listing_id: z.number().optional(),
    asin: z.string().optional(),
    rating: z.number().int().min(1).max(5),
    title: z.string(),
    content: z.string(),
    review_date: dateField,
    status: z.enum(['new', 'processing', 'resolved']).default('new'),
  }),
  beforeSave: (_c, b, row) => ({
    ...b,
    ...classifyReview(b.content ?? row?.content, b.rating ?? row?.rating),
  }),
});
routes.post('/reviews/:id/analyze', requirePerm('cs:review:write'), (c) => {
  const db = c.get('db');
  const row = requireRow(db, 'reviews', idParam(c));
  checkStore(c, row.store_id);
  return ok(
    c,
    db.update('reviews', row.id, classifyReview(row.content, row.rating)),
  );
});
resource(routes, {
  path: '/voice',
  table: 'buyer_voice',
  perm: 'cs:voc',
  storeScoped: true,
  search: ['asin', 'reason'],
  body: z.object({
    store_id: z.number(),
    asin: z.string(),
    ncx_rate: z.number().min(0).max(1),
    orders: z.number().int().min(0),
    returns: z.number().int().min(0),
    health: z.enum(['good', 'fair', 'poor', 'very_poor']),
    reason: z.string().optional(),
    date: dateField,
  }),
});
resource(routes, {
  path: '/rma',
  table: 'rma_orders',
  perm: 'cs:rma',
  storeScoped: true,
  search: ['rma_no', 'reason'],
  immutable: true,
  body: z.object({
    store_id: z.number(),
    order_id: z.number(),
    sku_id: z.number(),
    qty: z.number().int().positive(),
    reason: z.string().min(1),
  }),
  beforeSave(c, b) {
    const order = requireRow(c.get('db'), 'orders', b.order_id);
    if (order.store_id !== b.store_id) throw badRequest('订单店铺不匹配');
    if (!['shipped','delivered'].includes(order.status)) throw badRequest('只有已发货或已送达订单可以申请退货');
    const db=c.get('db');
    const item = db.get<any>('SELECT SUM(qty) qty FROM order_items WHERE order_id=? AND sku_id=?',b.order_id,b.sku_id);
    const existing = db.get<any>("SELECT COALESCE(SUM(qty),0) qty FROM rma_orders WHERE order_id=? AND sku_id=? AND status IN ('requested','received')",b.order_id,b.sku_id);
    if (!item?.qty || b.qty+existing.qty > item.qty) throw badRequest('累计申请退货数量超过订单商品数量');
    return {
      ...b,
      rma_no: nextNo(c.get('db'), 'rma', 'RMA'),
      status: 'requested',
      created_by: c.get('user').id,
    };
  },
});
routes.post('/rma/:id/receive', requirePerm('cs:rma:write'), async (c) => {
  const db = c.get('db');
  const b = await parseBody(c, z.object({ warehouse_id: z.number() }));
  return ok(
    c,
    db.tx(() => {
      const r = requireRow(db, 'rma_orders', idParam(c));
      checkStore(c, r.store_id);
      if (r.status !== 'requested') throw badRequest('退货已处理');
      requireRow(db, 'warehouses', b.warehouse_id);
      const total = db
        .all<any>(
          "SELECT qty FROM rma_orders WHERE order_id=? AND sku_id=? AND status='received'",
          r.order_id,
          r.sku_id,
        )
        .reduce((a, r) => a + r.qty, 0);
      const item = db.get<any>('SELECT SUM(qty) qty,SUM(qty*unit_cost_cny)/SUM(qty) unit_cost_cny FROM order_items WHERE order_id=? AND sku_id=?',r.order_id,r.sku_id);
      if (!item?.qty || total + r.qty > item.qty)
        throw badRequest('累计退货数量超过订单商品数量');
      postMovement(db, {
        sku_id: r.sku_id,
        warehouse_id: b.warehouse_id,
        qty: r.qty,
        unit_cost: Number.isFinite(item.unit_cost_cny) && item.unit_cost_cny > 0 ? item.unit_cost_cny : undefined,
        type: 'return_in',
        ref_type: 'rma',
        ref_id: r.id,
        created_by: c.get('user').id,
      });
      return db.update('rma_orders', r.id, {
        status: 'received',
        warehouse_id: b.warehouse_id,
        received_at: new Date().toISOString(),
      });
    }),
  );
});
resource(routes, {
  path: '/tickets',
  table: 'cs_tickets',
  perm: 'cs:ticket',
  storeScoped: true,
  search: ['subject', 'description'],
  body: z.object({
    store_id: z.number(),
    order_id: z.number().optional(),
    subject: z.string().min(1),
    description: z.string().min(1),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
    assignee_id: z.number().optional(),
  }),
});
routes.post(
  '/tickets/:id/resolve',
  requirePerm('cs:ticket:write'),
  async (c) => {
    const db = c.get('db');
    const row = requireRow(db, 'cs_tickets', idParam(c));
    checkStore(c, row.store_id);
    const b = await parseBody(c, z.object({ resolution: z.string().min(1) }));
    if (row.status === 'resolved') throw badRequest('工单已解决');
    return ok(
      c,
      db.update('cs_tickets', row.id, {
        ...b,
        status: 'resolved',
        resolved_at: new Date().toISOString(),
      }),
    );
  },
);
resource(routes, {
  path: '/invoices',
  table: 'customer_invoices',
  perm: 'cs:invoice',
  storeScoped: true,
  search: ['invoice_no', 'company'],
  body: z.object({
    store_id: z.number(),
    order_id: z.number(),
    company: z.string().min(1),
    vat_no: z.string().optional(),
    address: z.string().optional(),
  }),
  beforeSave(c, b, row) {
    const order = requireRow(
      c.get('db'),
      'orders',
      b.order_id ?? row?.order_id,
    );
    if (order.store_id !== (b.store_id ?? row?.store_id))
      throw badRequest('订单店铺不匹配');
    return row
      ? b
      : { ...b, invoice_no: nextNo(c.get('db'), 'invoice', 'INV') };
  },
});
const escape = (v: unknown) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        ch
      ]!,
  );
routes.get('/invoices/:id/print', requirePerm('cs:invoice:read'), (c) => {
  const db = c.get('db');
  const r = requireRow(db, 'customer_invoices', idParam(c));
  checkStore(c, r.store_id);
  const order = requireRow(db, 'orders', r.order_id);
  const items = db.find<any>('order_items', {
    where: { order_id: r.order_id },
  });
  return c.html(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${escape(r.invoice_no)}</title><style>body{font:16px sans-serif;padding:40px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:10px}</style><h1>商业发票 ${escape(r.invoice_no)}</h1><p>${escape(r.company)} · VAT ${escape(r.vat_no)}</p><p>${escape(r.address)}</p><p>订单 ${escape(order.order_no)}</p><table><tr><th>商品</th><th>数量</th><th>单价</th></tr>${items.map((it) => `<tr><td>${escape(it.title)}</td><td>${it.qty}</td><td>${it.price} ${escape(order.currency)}</td></tr>`).join('')}</table><p>合计 ${order.total} ${escape(order.currency)}</p></html>`,
  );
});
export default routes;
export const label = '客服';
export const description =
  '邮件处理、关怀邮件、买家之声、评论、退货入库、工单与发票；邮件使用本地演示发件箱';
