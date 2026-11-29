import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../lib/http.ts';
import {
  ok,
  paged,
  listQuery,
  parseQuery,
  requirePerm,
  idParam,
} from '../../lib/http.ts';
import { resource, requireRow } from '../../lib/resource.ts';
import { exportData } from '../../core/transfer.ts';
import { salesAnalysis, analysisSchema } from './analytics.ts';
const routes = new Hono<AppEnv>();
for (const [path, perm, dimension] of [
  ['sales', 'ops:sales_stat:read', 'day'],
  ['sales-board', 'ops:sales_board:read', 'store'],
  ['products', 'stats:product_performance:read', 'listing'],
  ['returns', 'ops:returns:read', 'sku'],
] as const) {
  routes.get(`/${path}`, requirePerm(perm), (c) => {
    const q = parseQuery(c, analysisSchema);
    const result = salesAnalysis(
      c.get('db'),
      { ...q, dimension: c.req.query('dimension') ? q.dimension : dimension },
      c.get('user'),
    );
    if (c.req.query('export'))
      return exportData(c, {
        filename: path,
        columns: [
          'name',
          'units',
          'sales',
          'orders',
          'sessions',
          'conversion',
          'refunds',
          'refund_amount',
          'ad_spend',
          'acos',
        ],
        labels: [
          '维度',
          '销量',
          '销售额(CNY)',
          '订单数',
          '访客',
          '转化率',
          '退款件数',
          '退款额(CNY)',
          '广告花费(CNY)',
          'ACOS',
        ],
        rows: result.items,
      });
    const { page, pageSize } = listQuery(c);
    return paged(
      c,
      {
        items: result.items.slice((page - 1) * pageSize, page * pageSize),
        total: result.items.length,
        page,
        pageSize,
      },
      {
        summary: result.summary,
        previous: result.previous,
        year: result.year,
        note: result.note,
      },
    );
  });
}
resource(routes, {
  path: '/custom',
  table: 'custom_reports',
  perm: 'stats:custom_report',
  search: ['name'],
  body: z.object({
    name: z.string().min(1),
    dimension: analysisSchema.shape.dimension,
    metrics: z
      .array(
        z.enum([
          'sales',
          'units',
          'orders',
          'sessions',
          'conversion',
          'refunds',
          'ad_spend',
          'ad_sales',
          'acos',
          'ctr',
        ]),
      )
      .min(1),
    filters: analysisSchema.partial().default({}),
  }),
  beforeSave: (c, b) => ({ ...b, created_by: c.get('user').id }),
});
routes.get('/custom/:id/run', requirePerm('stats:custom_report:read'), (c) => {
  const row = requireRow(c.get('db'), 'custom_reports', idParam(c));
  const result = salesAnalysis(
    c.get('db'),
    { ...row.filters, ...c.req.query(), dimension: row.dimension },
    c.get('user'),
  );
  const metrics = row.metrics as string[];
  const items = result.items.map((item) =>
    Object.fromEntries(
      ['id', 'key', 'name', ...metrics].map((key) => [
        key,
        (item as Record<string, unknown>)[key],
      ]),
    ),
  );
  return ok(c, { ...result, items, metrics });
});
export default routes;
export const label = '统计';
export const description =
  '销量、销售看板、产品表现、同比环比、退货分析与自定义报表';
