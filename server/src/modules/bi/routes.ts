import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, AppContext } from '../../lib/http.ts';
import {
  ok,
  parseBody,
  idParam,
  requirePerm,
  badRequest,
  hasPerm,
  forbidden,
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
  present: (c, row) => ({ ...row, can_query: canQueryDataset(c, row) }),
  perm: 'bi:dataset',
  search: ['name'],
  body: z.object({
    name: z.string().min(1),
    kind: z.enum(['sales', 'profit', 'inventory', 'purchase', 'upload']),
    dimension: z.string().min(1).optional(),
    source_id: z.number().optional(),
  }),
  beforeSave: (c, b, row) => {
    const merged = { ...row, ...b };
    const available = capabilities(c, merged);
    const dimension = b.dimension ?? row?.dimension ?? available.dimensions[0];
    if (!available.dimensions.includes(dimension))
      throw badRequest('该数据集不支持所选维度');
    if (!available.metrics.length)
      throw badRequest('数据源没有可汇总的数值字段');
    return { ...b, dimension, created_by: c.get('user').id };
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
    dimension: z.string().min(1).optional(),
    metric: z.string().min(1).optional(),
  }),
  beforeSave: (c, b, row) => {
    const datasetRow = requireRow(
      c.get('db'),
      'bi_datasets',
      b.dataset_id ?? row?.dataset_id,
    );
    const available = capabilities(c, datasetRow);
    const dimension = b.dimension ?? row?.dimension ?? datasetRow.dimension;
    const metric = b.metric ?? row?.metric ?? available.metrics[0];
    if (
      !available.dimensions.includes(dimension) ||
      !available.metrics.includes(metric)
    )
      throw badRequest('图表维度或指标不受该数据集支持');
    return { ...b, dimension, metric, created_by: c.get('user').id };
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
function canQueryDataset(c: AppContext, row: Record<string, any>): boolean {
  return row.kind !== 'profit' || hasPerm(c, 'finance:profit:read');
}
function capabilities(
  c: AppContext,
  row: Record<string, any>,
): { dimensions: string[]; metrics: string[] } {
  if (!canQueryDataset(c, row))
    throw forbidden('查看利润数据集需要财务利润权限，请联系管理员授权');
  if (row.kind === 'sales')
    return {
      dimensions: [...analysisSchema.shape.dimension.unwrap().options],
      metrics: [...metric.options],
    };
  if (row.kind === 'profit')
    return {
      dimensions: ['day', 'store', 'order'],
      metrics: [
        'sales',
        'profit',
        'units',
        'orders',
        'refunds',
        'commission',
        'fulfillment',
        'purchase_cost',
        'first_leg',
        'ad_spend',
        'expenses',
        'margin',
      ],
    };
  if (row.kind === 'inventory')
    return {
      dimensions: ['sku', 'warehouse'],
      metrics: ['sales', 'units', 'inbound', 'reserved', 'locked', 'damaged'],
    };
  if (row.kind === 'purchase')
    return {
      dimensions: ['supplier', 'warehouse', 'day'],
      metrics: ['sales', 'units', 'orders', 'paid'],
    };
  const source = requireRow(c.get('db'), 'bi_sources', row.source_id);
  const rows = source.rows as Record<string, unknown>[];
  const columns = source.columns as string[];
  return {
    dimensions: columns,
    metrics: columns.filter(
      (key) =>
        rows.some((r) => String(r[key] ?? '').trim() !== '') &&
        rows.every(
          (r) =>
            String(r[key] ?? '').trim() === '' ||
            Number.isFinite(Number(r[key])),
        ),
    ),
  };
}
export function dataset(
  c: AppContext,
  id: number,
  config: Record<string, any> = {},
) {
  const db = c.get('db');
  const row = requireRow(db, 'bi_datasets', id);
  const filters = { ...c.req.query(), ...config };
  const available = capabilities(c, row);
  const dimension = filters.dimension ?? row.dimension;
  const selectedMetric = filters.metric ?? available.metrics[0];
  if (!available.dimensions.includes(dimension))
    throw badRequest('该数据集不支持所选维度');
  if (!available.metrics.includes(selectedMetric))
    throw badRequest('该数据集不支持所选指标，请选择实际数值字段');
  const validDate = (date: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(Date.parse(date)).toISOString().slice(0, 10) === date;
  if (
    (filters.from && !validDate(filters.from)) ||
    (filters.to && !validDate(filters.to)) ||
    (filters.from && filters.to && filters.from > filters.to)
  )
    throw badRequest('日期范围不正确');
  if (row.kind === 'sales')
    return salesAnalysis(db, { ...filters, dimension }, c.get('user'));
  if (row.kind === 'profit') {
    const result = profitReport(db, {
      from: filters.from,
      to: filters.to,
      storeId: Number(filters.store_id) || undefined,
      user: c.get('user'),
      group: dimension === 'day' ? 'date' : (dimension as 'store' | 'order'),
    });
    return {
      ...result,
      items: result.items.map((r) => ({
        ...r,
        name: dimension === 'store' ? r.store : r.key,
      })),
    };
  }
  if (row.kind === 'inventory') {
    const field = dimension === 'warehouse' ? 'w.id' : 'k.id';
    const name = dimension === 'warehouse' ? 'w.name' : 'k.sku';
    const items = db.all<any>(
      `SELECT ${name} AS name,SUM(s.available) AS units,SUM(s.in_transit) AS inbound,SUM(s.reserved) AS reserved,SUM(s.locked) AS locked,SUM(s.damaged) AS damaged,SUM(s.available*k.unit_cost) AS sales FROM stock s JOIN skus k ON k.id=s.sku_id JOIN warehouses w ON w.id=s.warehouse_id GROUP BY ${field}`,
    );
    return {
      items,
      currency: 'CNY',
      note: '共享仓库数据不按店铺拆分；库存金额使用SKU采购成本，历史计价请使用库存报表。',
    };
  }
  if (row.kind === 'purchase') {
    const names: Record<string, string> = {
      supplier: 's.name',
      warehouse: 'w.name',
      day: 'substr(p.created_at,1,10)',
    };
    const params: unknown[] = [];
    const where = ["p.status<>'cancelled'"];
    if (filters.from) {
      where.push('substr(p.created_at,1,10)>=?');
      params.push(filters.from);
    }
    if (filters.to) {
      where.push('substr(p.created_at,1,10)<=?');
      params.push(filters.to);
    }
    const items = db.all<any>(
      `SELECT ${names[dimension]} AS name,COUNT(*) AS orders,SUM(p.total_qty) AS units,SUM(p.total_amount*p.exchange_rate) AS sales,SUM(p.paid_amount*p.exchange_rate) AS paid FROM purchase_orders p JOIN suppliers s ON s.id=p.supplier_id JOIN warehouses w ON w.id=p.warehouse_id WHERE ${where.join(' AND ')} GROUP BY ${names[dimension]}`,
      ...params,
    );
    return {
      items,
      currency: 'CNY',
      note: '采购为共享供应链数据，金额按采购单历史汇率折算CNY；不按店铺拆分。',
    };
  }
  const source = requireRow(db, 'bi_sources', row.source_id);
  const rows = source.rows as Record<string, unknown>[];
  const groups = new Map<string, number>();
  for (const r of rows) {
    const name = String(r[dimension] ?? '未分组');
    groups.set(name, (groups.get(name) ?? 0) + Number(r[selectedMetric] || 0));
  }
  return {
    items: [...groups].map(([name, value]) => ({
      name,
      [selectedMetric]: value,
    })),
    columns: source.columns,
  };
}
routes.get('/datasets/:id/options', requirePerm('bi:dataset:read'), (c) =>
  ok(c, capabilities(c, requireRow(c.get('db'), 'bi_datasets', idParam(c)))),
);
routes.post('/query', requirePerm('bi:analysis:read'), async (c) => {
  const body = await parseBody(
    c,
    z.object({
      dataset_id: z.number(),
      dimension: z.string().optional(),
      metric: z.string().optional(),
      store_id: z.number().int().positive().optional(),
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
  const allCharts = (row.chart_ids as number[]).map((id) =>
    requireRow(c.get('db'), 'bi_charts', id),
  );
  const visible = allCharts.filter((chart) =>
    canQueryDataset(c, requireRow(c.get('db'), 'bi_datasets', chart.dataset_id)),
  );
  const charts = visible.map((chart) => ({
    ...chart,
    data: dataset(c, chart.dataset_id, {
      dimension: chart.dimension,
      metric: chart.metric,
    }),
  }));
  return ok(c, { ...row, charts, hidden_charts: allCharts.length - visible.length });
});
export default routes;
export const label = 'BI';
export const description =
  '可视化分析、50 种图表预设、数据集、CSV/XLSX 数据源与经营驾驶舱';
