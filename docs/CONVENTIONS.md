# openlingxing 开发规范（模块开发契约）

本文档是给贡献者和并行开发 agent 的**唯一契约**。新增任何业务模块前请通读；所有现有模块都遵守这里的约定。

## 1. 总体架构

```
openlingxing/
├── server/src/
│   ├── index.ts          # 启动入口（serve）
│   ├── app.ts            # createApp(): 加载模块 → 建表 → 种子 → 挂载路由 → 静态文件
│   ├── cli.ts            # seed / migrate / create-user / reset-password
│   ├── core/             # 框架层：schema(用户/角色/店铺/审批/设置/日志)、auth、中间件、路由(/api/auth,/api/settings,/api/jobs,…)
│   ├── lib/              # http 帮助函数、auth、approvals(审批库)、webhooks、xlsx、config、json
│   ├── db/               # Db(node:sqlite DAO)、schema(defineTable)、seed(SeedContext/nextNo)、random(Rng)
│   └── modules/<name>/   # 业务模块（见 §2），由 app.ts 自动发现
├── shared/               # 前后端共用：常量、字典、工具函数、费用模型、权限注册表
├── web/src/
│   ├── app/              # AppShell、路由注册(router.tsx)、菜单分组(menu.ts)
│   ├── api/              # api client + hooks(useListQuery/useGet/useOptions)
│   ├── components/       # ResourcePage、SearchForm、DataTable、EntityForm、ChartCard、StatCard…
│   ├── pages/<module>/   # 页面模块（见 §6），由 router.tsx 自动发现
│   └── stores/           # zustand：auth / ui
└── tests/                # vitest 接口测试
```

运行时：Node ≥ 22.18，服务端 TS 由 Node **直接 type-strip 运行**（无构建步骤）；前端 Vite 构建。

## 2. 服务端模块结构

目录 `server/src/modules/<name>/`，四个可选文件，全部由 `core/loader.ts` 自动加载，无需注册：

| 文件 | 导出 | 说明 |
|---|------|---|
| `schema.ts` | `export const tables: TableDef[]` | 表定义（`defineTable`） |
| `routes.ts` | `export default new Hono<AppEnv>()` ；可选 `export const mount`、`publicPaths`、`label`、`description` | 挂载到 `/api/<name>`（或 `mount`） |
| `seed.ts` | `export default { order, description, run(ctx), ensure?(db) }` | 演示数据 / 必需基础数据 |
| `jobs.ts` | `export const jobs: JobDef[]` | 定时任务 |

子路由可以拆到 `routes/*.ts`，每个文件导出一个 `Hono` 子应用，在 `routes.ts` 里 `routes.route('/', subRouter)` 挂载。

**相对路径深度**（容易出错）：

| 文件位置 | → lib/core/db | → shared |
|---|---|---|
| `modules/<m>/*.ts` | `../../lib/x.ts` | `../../../../shared/x.ts` |
| `modules/<m>/routes/*.ts` | `../../../lib/x.ts` | `../../../../../shared/x.ts` |

**Node type-strip 限制（必须遵守）**：

- 禁止 `enum`、`namespace`、构造函数参数属性（`constructor(public x)`）。
- 所有 import 必须带 `.ts` 扩展名；类型只能用 `import type`（或 `import { type X }`）。
- 不要在文件底部追加 import；不要留 `void x;` 之类的占位。

## 3. 数据层 `server/src/db/db.ts`

```ts
const db = c.get('db');                       // 请求内获取（AppEnv.Variables.db）
db.insert<Row>('table', { col: val, json_col: {a:1} });   // 返回完整行；可显式传 id（种子用）
db.insertMany('table', rows);                 // 批量，返回行数
db.update<Row>('table', id, patch);           // 自动更新 updated_at；忽略未知字段
db.updateWhere('table', patch, where);        // 返回变更行数
db.delete('table', id); db.deleteWhere('table', where);
db.findById<Row>('table', id); db.findOne('table', where); db.find('table', { where, orderBy, limit, offset });
db.count('table', where); db.paginate('table', page, pageSize, { where, orderBy });
db.has('table'); db.tableNames();             // 跨模块可选表是否存在
// 原生 SQL（带语句缓存）
db.all<T>(sql, ...params); db.get<T>(sql, ...params); db.run(sql, ...params);
db.tx(() => { ...同步代码... });              // 可重入事务（嵌套=savepoint）。回调禁止 await！
```

- `where` 写法：`[{ field: 'status', value: 'active' }, { field: 'total', op: 'gte', value: 100 }, { or: [...] }]`，op ∈ eq/ne/gt/gte/lt/lte/like/notLike/in/notIn/isNull/isNotNull/between。字段名会校验（防注入/拼写）。
- 列类型约定：SQL 声明为 `JSON` → 自动 stringify/parse；`BOOLEAN` → 1/0 ↔ true/false；`INTEGER/REAL` → number；其余 → string（Date 自动转 ISO）。
- **原生 SQL 读出的 JSON 列是字符串**，用 `maybeJson(row.col, fallback)`（`lib/json.ts`）解析。
- 表结构变更：直接改 `defineTable`，启动时自动 `ALTER TABLE ADD COLUMN`（新列需可空或有默认值）。
- 外部模块的表可能不存在（单模块测试时），用 `db.has('xxx')` 守卫。

## 4. 表定义 `defineTable`

```ts
defineTable({
  name: 'purchase_orders',
  comment: '采购单',
  columns: { po_no: 'TEXT NOT NULL UNIQUE', supplier_id: 'INTEGER NOT NULL', qty: 'INTEGER NOT NULL DEFAULT 0',
             amount: 'REAL NOT NULL DEFAULT 0', status: "TEXT NOT NULL DEFAULT 'draft'", items: "JSON NOT NULL DEFAULT '[]'",
             approved_at: 'TEXT', is_active: 'BOOLEAN NOT NULL DEFAULT 1' },
  indexes: ['supplier_id', 'status,created_at'],     // 或 '!col' = UNIQUE index
  unique: [['po_no']],                               // 复合唯一
  // primaryKey: 'code'  或 ['listing_id','date']      — 不写则自增 id
  // timestamps: false                                 — 不写则自动 created_at/updated_at
})
```

金额用 `REAL`（CNY 本位，2 位小数，用 `Math.round(v*100)/100`）；时间用 ISO 字符串；日期 `YYYY-MM-DD`。

## 5. HTTP 帮助函数 `server/src/lib/http.ts`

```ts
ok(c, data, status=200)                     // { ok:true, data }
paged(c, page, extra)                       // { ok:true, data:{ items,total,page,pageSize,...extra } }
listQuery(c, { sort: ['-created_at'] })     // 读 page/pageSize/sort（'-字段'=倒序）
parseBody(c, zodSchema) / parseQuery(c, zodSchema)   // 400 + 字段级错误
idParam(c)                                  // 正整数校验
requirePerm('supply:purchase_order:write')  // 路由级权限守卫
HttpError / badRequest(msg) / notFound(msg) / conflict(msg) / forbidden(msg)
```

路由模板（列表接口必须支持 page/pageSize/sort/筛选/导出）：

```ts
routes.get('/orders', requirePerm('supply:purchase_order:read'), (c) => {
  const db = c.get('db');
  const { page, pageSize, sort } = listQuery(c, { sort: ['-id'] });
  const q = parseQuery(c, z.object({ keyword: z.string().optional(), status: z.string().optional(), from: z.string().optional(), to: z.string().optional() }));
  const parts: string[] = []; const params: unknown[] = [];
  if (q.status) parts.push('o.status = ?'), params.push(q.status);
  const where = parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  if (c.req.query('export')) return exportData(c, { filename: 'purchase-orders', columns: [...], labels: [...], rows: db.all(`SELECT ... ${where}`, ...params) });
  const total = db.get<{ n: number }>(`SELECT COUNT(*) n FROM ... ${where}`, ...params)!.n;
  const items = db.all(`SELECT ... ${where} ORDER BY o.id DESC LIMIT ? OFFSET ?`, ...params, pageSize, (page - 1) * pageSize);
  return paged(c, { items, total, page, pageSize }, { summary: { total: db.count('purchase_orders') } });
});
```

`exportData(c, spec)`（`core/transfer.ts`）会记录到导出中心并按 `?format=csv|xlsx` 输出。导入：`readUpload(c)` + `uploadedRecords()` / `sheetToRecords(parseXlsx(bytes))`。

**权限码**在 `shared/permissions.ts` 注册（`module:resource:action`），新资源请追加到对应模块；页面与接口必须使用同一套码。

**当前用户**：`c.get('user')` → `{ id, username, name, dept_id, role_code, permissions[], is_admin, data_scope }`。数据权限：`storeScopeSql(user, 'o.store_id')` / `storeConds(user)` / `assertStoreAccess(user, storeId)`（`core/middleware.ts`）。

## 6. 审批、通知、Webhook（跨模块能力）

```ts
import { submitApproval, onApprovalFinal, decide, latestForDoc } from '../../lib/approvals.ts';
// 提交审批（没有配置审批流 → 返回 null，调用方视为直接通过）
const instanceId = submitApproval(db, user, { docType: 'purchase_order', docTable: 'purchase_orders', docId, docNo, title, summary });
if (instanceId) db.update('purchase_orders', docId, { status: 'pending_approval' });
// 终审通过/驳回的副作用：状态列会自动置为 approved/rejected，此外可注册钩子
onApprovalFinal('transfer_order', ({ db, instance, approved }) => { if (approved) moveStock(db, instance.doc_id!); });
```
新单据类型：`registerDocType(type, label, table)`（`modules/system/routes/approvals.ts`）。

```ts
import { notify, notifyRole } from '../../core/routes.ts';   // 站内信
notify(db, [userId], { title, content, type, level: 'info'|'warn'|'critical', link: '/path' });
import { emitWebhook } from '../../lib/webhooks.ts';
emitWebhook(db, 'purchase_order.created', { id });
```

## 7. 种子数据 `seed.ts`

```ts
const seed: SeedDef = {
  order: 50,                       // 决定执行顺序，见下表
  description: '采购：供应商 / 采购单',
  ensure(db) { /* 幂等地创建必需基础数据，空库启动时也会执行 */ },
  run(ctx) { /* 演示数据；ctx = { db, rng, today, now, days, shared } */ },
};
export default seed;
```

- **确定性**：只用 `ctx.rng`（`Rng`：`int/float/chance/pick/pickMany/weighted/normal/shuffle/string/code`），不要用 `Math.random()`。
- 批量插入用 `db.insertMany`；可显式指定 `id` 以便引用。`ctx.today` 是 UTC 日期，历史天数 `ctx.days`（默认 120）。
- 单据编号：`nextNo(db, 'purchase_order', 'PO')` → `PO000001`（种子中会推进序列，正式使用时继续递增）。
- 演示账号密码均为 `demo123`；`ctx.shared.users` 可按 username 查 id。

**执行顺序**（order）：system 10 → catalog 20 → sales 30 → inventory 40 → purchase 50 → logistics 60 → ads 70 → finance 80 → cs 90 → tools 100 → warnings 110 → bi / platform / ai 120。

**`ctx.shared` 由前面模块提供**（只读，不要改结构）：

| key | 内容 | 来源 |
|---|---|---|
| `stores` | `[{id, code, marketplace, currency, platform, name}]`，10 个店铺（7 amazon + temu/tiktok/shopify） | system |
| `storeIds` | `{ 'US-FLAG': 1, ... }` | system |
| `amazonStores` | 仅 amazon 店铺 | system |
| `users` | `[{id, username, name, role_id, dept_id}]` | system |
| `tags` | `[{id, name, type}]` | system |
| `products` / `skus` | 全量 SPU / SKU 行（SKU 含 weight_g、尺寸、unit_cost、first_leg_cost、lead_time_days、safety_stock_days、target_cover_days、min_order_qty、category_id、owner_id）。`skus[].attributes` 是 **JSON 字符串** | catalog |
| `demand` | `{ [sku]: { base, trend, seasonality, adShare, price, launch } }` 需求画像 | catalog |
| `listings` | 全量 Listing 行（含 store_id、sku_id、price、currency、launch_date、fulfillment、fba 相关） | sales |
| `daily` | `listing_daily_stats` 全部行数组（listing_id, date, sessions, units_ordered, sales_amount, ad_spend, ad_sales, ad_clicks, ad_impressions, refunds, rating, fba_available, fba_inbound, …） | sales |
| `salesBySkuDay` | `Map<sku_id, [{day, units}]>` —— 各 SKU 每日销量（用于库存消耗 / 采购 / 补货模拟） | sales |
| `finalStock` | `Map<sku_id, { available, inbound }>` —— 演示期末 FBA 库存 | sales |
| `asinBySku` | `{ [sku]: asin }` | sales |
| `orderCount` / `fbmOrderCount` | 订单数量 | sales |

数据库里的真实业务表（`orders`、`order_items`、`customers`、`listings`、`listing_daily_stats`、`promotions`、`order_rules`、`waves`、`removal_orders`、`operations_logs` 等）请直接用 SQL 查询。

## 8. 前端页面模块 `web/src/pages/<module>/`

```
pages/purchase/
├── routes.tsx        # export const routes: RouteDef[]
├── OrdersPage.tsx    # default export 页面组件
└── ...
```

```tsx
import { lazy } from 'react';
import type { RouteDef } from '../../app/menu.ts';
export const routes: RouteDef[] = [
  { path: '/purchase/orders', name: '采购单', group: 'supply', order: 10, perm: 'supply:purchase_order:read', component: lazy(() => import('./OrdersPage.tsx')) },
  // parent: '/purchase/orders'  → 在侧栏里嵌套为该菜单的子项（二级菜单）
];
```

`group` 取值与顺序见 `web/src/app/menu.ts`（home/ops/cs/tools/supply/logistics/finance/ads/stats/bi/ai/platform/system）。**路由组件请用 `lazy(() => import('./XPage.tsx'))`**。

### 8.1 通用列表页 `ResourcePage`（覆盖 80% 页面）

```tsx
<ResourcePage<Row>
  title="采购单" desc="…" endpoint="/api/purchase/orders"
  perm="supply:purchase_order:read" writePerm="supply:purchase_order:write" deletePerm="…"
  columns={[...]}                       // antd ColumnType；sorter:true 的列按 dataIndex 排序
  searchFields={[{ name: 'keyword', label: '关键词', type: 'text' }, { name: 'status', label: '状态', type: 'select', options },
                { name: 'date', label: '日期', type: 'dateRange', rangeKeys: ['from','to'] },
                { name: 'store_id', label: '店铺', type: 'remoteSelect', remote: { endpoint: '/api/system/stores/options' } }]}
  formFields={[{ name: 'po_no', label: '单号', type: 'text', required: true, span: 12 }, ...]}   // 有则自动提供新建/编辑弹窗
  defaultSort="-id" exportName="purchase-orders"
  importConfig={{ title: '导入', params: { store_id: '1' } }}      // 调 POST {endpoint}/import
  stats={(summary, data) => <StatCards ... />}                     // 列表上方的统计条
  rowActions={(row, ctx) => [{ label: '审核', perm: '...', confirm: '确认？', onClick: async () => { await api.post(...); ctx.refetch(); } }]}
  batchActions={(ctx) => [{ label: '批量审核', perm: '...', onClick: async (rows) => {...} }]}
  toolbar={({ refetch }) => <Button onClick={...}>…</Button>}
  detail={(row, ctx) => <DescriptionList items={[...]} />}         // 点击行打开详情抽屉
  detailTitle={(row) => row.po_no} detailWidth={900}
  hideDefaultActions actionsColumnWidth={180} disableCreate disableDelete disableExport
/>
```

`ctx` 提供：`refetch() / openEdit(row) / openDetail(row) / remove(row) / setSelected(rows) / list`。

字段类型（`components/fields.ts`）：text / textarea / number / select / remoteSelect / remoteMultiSelect / date / dateRange / numberRange / switch / json / tags / user / image。远程下拉 `remote.search: true` 时会把输入作为 `keyword` 参数请求。

### 8.2 数据获取

```ts
const list = useListQuery<Row>('/api/x', { defaultSort: '-id', extraParams: { status: 'active' } });
// list.items / total / summary / query.data(含模块额外字段) / filters / setFilters / resetFilters / setPage / setSort / doExport(name, 'csv'|'xlsx')
const { data, isLoading, refetch } = useGet<T>('/api/x', { id: 1 });
const { options, isLoading } = useOptions<T>('/api/system/users/options', { labelKey: ['name','username'] });
await api.get / post / put / delete<T>(path, body?) ; api.upload(path, file)
```

URL 参数即列表状态（page/pageSize/sort/筛选），页面可直接用 `?status=active` 打开。全局店铺筛选（顶栏）会自动附加 `store_id` 到所有 GET 请求，接口需支持 `store_id` 参数。

### 8.3 组件与风格

- `PageContainer`（标题/描述/右侧按钮）、`StatCard`、`ChartCard`（ECharts，已适配主题；不传 option 可做标题面板）、`StatusTag`（配字典）、`DescriptionList`、`JsonView`、`PermissionGate`/`useCan`、`Money/Num/Pct/Delta/DateTime`。
- 状态字典放 `shared/dicts/<module>.ts`：`export const PO_STATUS: Record<string, { label: string; color: string }>`，并用 `dictOptions()` 生成筛选项。
- UI 文案中文；金额显示用 `Money`；时间用 `DateTime`；表格 `size="small"`；权限控制必须同时覆盖接口（`requirePerm`）与界面（`perm`/`PermissionGate`）。
- 不要在组件里写死店铺 id；需要店铺列表用 `/api/system/stores/options`。

## 9. 测试

```ts
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppHandle } from '../server/src/app.ts';
let h: AppHandle; let cookie = '';
beforeAll(async () => { h = await createApp({ dbPath: path.join(mkdtempSync(...), 't.sqlite'), seedDemo: true }); });
const req = (method, url, body?, headers?) => h.app.request(url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, body: body && JSON.stringify(body) });
// 登录：POST /api/auth/login { username:'admin', password:'admin123' }，取 set-cookie 的第一段
```

`createApp({ modules?: string[] })` 可只加载部分模块；写操作前用 `db.tx` 事务包裹的接口请通过 HTTP 调用。测试文件放 `tests/<module>.test.ts`，运行 `npx vitest run`。

## 10. 并行开发协作规则（多 agent 同时工作时）

1. **只在自己负责的目录内写文件**：`server/src/modules/<m>/`、`web/src/pages/<m>/`、`shared/dicts/<m>.ts`、`tests/<m>.test.ts`。
2. 需要修改公共文件（lib/core/components/menu.ts/permissions.ts/其它模块）时：**不要直接改**，把需求写进自己模块目录下的 `NOTES.md`，由集成者处理。唯一例外：`shared/permissions.ts` 允许在对应模块下**追加**资源行；`web/src/app/menu.ts` 不许改。
3. 本地验证命令：`npx tsc -p tsconfig.server.json`、`cd web && npx tsc -p tsconfig.json`、`npx vitest run tests/<m>.test.ts`、`OLX_DB_PATH=/tmp/olx-<m>.sqlite PORT=88xx node server/src/cli.ts seed`。不要占用 8787/8799 端口；不要运行 `npm install`。
4. 交付标准：类型检查通过、种子可运行、测试通过、接口与页面权限码一致、没有占位代码（`TODO`/`void x`/假数据硬编码）。外部平台对接一律通过"演示连接器"实现并注明，不要伪造真实 API 调用。
