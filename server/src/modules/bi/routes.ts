import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, AppContext } from '../../lib/http.ts';
import {
  ok,
  parseBody,
  idParam,
  requirePerm,
  badRequest,
} from '../../lib/http.ts';
import { resource, requireRow } from '../../lib/resource.ts';
import { salesAnalysis, analysisSchema } from '../stats/analytics.ts';
import { profitReport } from '../finance/report.ts';
import { readUpload, uploadedRecords } from '../../core/transfer.ts';
const routes = new Hono<AppEnv>();
const metric = z.enum([
  'sales',
  'units',
  'orders',
  'sessions',
  'views',
  'ad_spend',
  'ad_sales',
  'refunds',
  'conversion',
  'acos',
]);
const type = z.enum(['bar', 'line', 'area', 'pie', 'funnel']);
resource(routes, {
  path: '/sources',
  table: 'bi_sources',
  perm: 'bi:datasource',
  search: ['name'],
  readOnly: true,
  body: z.object({
    name: z.string(),
    kind: z.string(),
    columns: z.array(z.string()),
  }),
});
routes.post(
  '/sources/import',
  requirePerm('bi:datasource:write'),
  async (c) => {
    const db = c.get('db');
    const upload = await readUpload(c);
    const rows = uploadedRecords(upload);
    if (!rows.length || rows.length > 50000)
      throw badRequest('请导入 1 至 50000 行 CSV / XLSX 数据');
    return ok(
      c,
      db.insert('bi_sources', {
        name: c.req.query('name') ?? '导入的数据源',
        kind: 'upload',
        rows,
        columns: Object.keys(rows[0]!),
        created_by: c.get('user').id,
      }),
      201,
    );
  },
);
resource(routes, {
  path: '/datasets',
  table: 'bi_datasets',
  perm: 'bi:dataset',
  search: ['name'],
  body: z.object({
    name: z.string().min(1),
    kind: z.enum(['sales', 'profit', 'inventory', 'purchase', 'upload']),
    dimension: analysisSchema.shape.dimension,
    source_id: z.number().optional(),
  }),
  beforeSave: (c, b, row) => {
    if ((b.kind ?? row?.kind) === 'upload')
      requireRow(c.get('db'), 'bi_sources', b.source_id ?? row?.source_id);
    return { ...b, created_by: c.get('user').id };
  },
});
resource(routes, {
  path: '/charts',
  table: 'bi_charts',
  perm: 'bi:analysis',
  search: ['name'],
  body: z.object({
    name: z.string().min(1),
    dataset_id: z.number(),
    chart_type: type.default('bar'),
    dimension: analysisSchema.shape.dimension,
    metric: metric.default('sales'),
  }),
  beforeSave: (c, b, row) => {
    requireRow(c.get('db'), 'bi_datasets', b.dataset_id ?? row?.dataset_id);
    return { ...b, created_by: c.get('user').id };
  },
});
resource(routes, {
  path: '/dashboards',
  table: 'bi_dashboards',
  perm: 'bi:dashboard',
  search: ['name'],
  body: z.object({
    name: z.string().min(1),
    chart_ids: z.array(z.number()).max(50),
  }),
  beforeSave: (c, b) => {
    for (const id of b.chart_ids ?? [])
      requireRow(c.get('db'), 'bi_charts', id);
    return { ...b, created_by: c.get('user').id };
  },
});
export function dataset(
  c: AppContext,
  id: number,
  config: Record<string, any> = {},
) {
  const db = c.get('db');
  const row = requireRow(db, 'bi_datasets', id);
  const filters = { ...c.req.query(), ...config };
  if (row.kind === 'sales')
    return salesAnalysis(
      db,
      { ...filters, dimension: filters.dimension ?? row.dimension },
      c.get('user'),
    );
  if (row.kind === 'profit')
    return profitReport(db, {
      from: filters.from,
      to: filters.to,
      storeId: Number(filters.store_id) || undefined,
      user: c.get('user'),
    });
  if (row.kind === 'inventory') {
    const items = db.all<any>(
      'SELECT k.sku AS name,SUM(s.available) AS units,SUM(s.in_transit) AS inbound,SUM(s.available*k.unit_cost) AS sales FROM stock s JOIN skus k ON k.id=s.sku_id GROUP BY k.id',
    );
    return {
      items,
      currency: 'CNY',
      note: '库存金额使用 SKU 采购成本，详细计价请使用库存报表。',
    };
  }
  if (row.kind === 'purchase') {
    const items = db.all<any>(
      'SELECT s.name,COUNT(*) AS orders,SUM(p.total_qty) AS units,SUM(p.total_amount) AS sales FROM purchase_orders p JOIN suppliers s ON s.id=p.supplier_id GROUP BY s.id',
    );
    return { items, currency: 'CNY' };
  }
  const source = requireRow(db, 'bi_sources', row.source_id);
  const rows = source.rows as Array<Record<string, unknown>>;
  const dimension = filters.dimension ?? Object.keys(rows[0] ?? {})[0];
  const m = filters.metric ?? 'sales';
  const groups = new Map<string, number>();
  for (const r of rows) {
    const name = String(r[dimension] ?? '未分组');
    groups.set(name, (groups.get(name) ?? 0) + (Number(r[m]) || 0));
  }
  return {
    items: [...groups].map(([name, value]) => ({ name, [m]: value })),
    columns: source.columns,
  };
}
routes.post('/query', requirePerm('bi:analysis:read'), async (c) => {
  const body = await parseBody(
    c,
    z.object({
      dataset_id: z.number(),
      dimension: z.string().optional(),
      metric: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
    }),
  );
  return ok(c, dataset(c, body.dataset_id, body));
});
routes.get('/datasets/:id/query', requirePerm('bi:dataset:read'), (c) =>
  ok(c, dataset(c, idParam(c))),
);
routes.get('/presets', requirePerm('bi:analysis:read'), (c) =>
  ok(
    c,
    type.options.flatMap((chart_type) =>
      metric.options.map((m) => ({
        key: `${chart_type}-${m}`,
        chart_type,
        metric: m,
      })),
    ),
  ),
);
routes.get('/dashboards/:id/view', requirePerm('bi:dashboard:read'), (c) => {
  const row = requireRow(c.get('db'), 'bi_dashboards', idParam(c));
  const charts = (row.chart_ids as number[])
    .map((id) => requireRow(c.get('db'), 'bi_charts', id))
    .map((chart) => ({
      ...chart,
      data: dataset(c, chart.dataset_id, {
        dimension: chart.dimension,
        metric: chart.metric,
      }),
    }));
  return ok(c, { ...row, charts });
});
export default routes;
export const label = 'BI';
export const description =
  '可视化分析、50 种图表预设、数据集、CSV/XLSX 数据源与经营驾驶舱';
