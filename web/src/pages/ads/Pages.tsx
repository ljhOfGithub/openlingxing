import { useLocation } from 'react-router-dom';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  Select,
  Space,
  InputNumber,
  Form,
  App,
  Alert,
  Input,
} from 'antd';
import {
  BusinessPage,
  storeField,
  type BusinessSpec,
} from '../../components/BusinessPage.tsx';
import type { FieldDef } from '../../components/fields.ts';
import { PageContainer } from '../../components/PageContainer.tsx';
import { ChartCard } from '../../components/ChartCard.tsx';
import { loadDashboardReport } from './dashboard.ts';
import { StatCard } from '../../components/StatCard.tsx';
import { Money, Num, Pct } from '../../components/format.tsx';
import { useUiStore } from '../../stores/auth.ts';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { PermissionGate } from '../../components/PermissionGate.tsx';
const base = '/api/ads';
const text = (name: string, label: string): FieldDef => ({
  name,
  label,
  type: 'text',
  required: true,
});
const num = (name: string, label: string, value?: number): FieldDef => ({
  name,
  label,
  type: 'number',
  required: true,
  min: 0,
  defaultValue: value,
});
const choice = (
  name: string,
  label: string,
  values: string[],
  value?: string,
): FieldDef => ({
  name,
  label,
  type: 'select',
  defaultValue: value,
  options: values.map((value) => ({ value, label: value })),
});
const campaign: FieldDef = {
  name: 'campaign_id',
  label: '广告活动',
  type: 'remoteSelect',
  required: true,
  remote: { endpoint: `${base}/campaigns` },
};
const group: FieldDef = {
  name: 'ad_group_id',
  label: '广告组',
  type: 'remoteSelect',
  required: true,
  remote: { endpoint: `${base}/groups` },
};
const reportColumns: BusinessSpec['columns'] = [
  { key: 'name', label: '统计维度', width: 230 },
  { key: 'currency', label: '币种' },
  { key: 'impressions', label: '曝光', kind: 'number' },
  { key: 'clicks', label: '点击', kind: 'number' },
  { key: 'spend', label: '花费', kind: 'money' },
  { key: 'sales', label: '销售额', kind: 'money' },
  { key: 'orders', label: '订单', kind: 'number' },
  { key: 'acos', label: 'ACOS', kind: 'percent' },
  { key: 'roas', label: 'ROAS', kind: 'number' },
  { key: 'ctr', label: 'CTR', kind: 'percent' },
  { key: 'cpc', label: 'CPC', kind: 'money' },
  { key: 'cvr', label: '转化率', kind: 'percent' },
];
const ruleFields: FieldDef[] = [
  storeField,
  text('name', '规则名称'),
  choice(
    'metric',
    '指标',
    ['acos', 'spend', 'sales', 'clicks', 'orders', 'cvr'],
    'acos',
  ),
  choice('operator', '条件', ['gt', 'lt', 'eq'], 'gt'),
  num('threshold', '阈值', 0.6),
  choice('action', '动作', ['pause', 'enable', 'adjust_bid'], 'pause'),
  {
    ...num('change_pct', '竞价变化比例（-0.9 至 1）', -0.1),
    min: -0.9,
    max: 1,
    precision: 2,
  },
  num('min_clicks', '最低点击数', 20),
  num('lookback_days', '统计天数', 7),
  num('min_bid', '最低竞价', 0.02),
  num('max_bid', '最高竞价', 5),
  {
    name: 'enabled',
    label: '启用本地执行',
    type: 'switch',
    defaultValue: false,
  },
  {
    name: 'managed_by_ai',
    label: '归入智能托管',
    type: 'switch',
    defaultValue: false,
  },
];
const specs: Record<string, BusinessSpec> = {
  campaigns: {
    title: '广告活动',
    desc: '管理 SP / SB / SD / DSP 与 SC / VC 广告结构；跨币种复制按系统配置汇率换算预算与竞价，所有调整仅落在本地模拟系统。',
    endpoint: `${base}/campaigns`,
    perm: 'ads:campaign',
    exportable: true,
    columns: [
      { key: 'name', label: '活动名称', width: 260 },
      { key: 'ad_type', label: '广告类型' },
      { key: 'account_type', label: '账户类型' },
      { key: 'daily_budget', label: '日预算', kind: 'money' },
      { key: 'currency', label: '币种' },
      { key: 'status', label: '状态' },
      { key: 'mode', label: '模式' },
    ],
    fields: [
      storeField,
      text('name', '活动名称'),
      choice('ad_type', '广告类型', ['SP', 'SB', 'SD', 'DSP'], 'SP'),
      choice('account_type', '账户类型', ['SC', 'VC'], 'SC'),
      num('daily_budget', '日预算', 20),
      {
        name: 'currency',
        label: '币种',
        type: 'text',
        placeholder: '留空使用店铺币种',
      },
      choice('status', '状态', ['enabled', 'paused', 'archived'], 'paused'),
    ],
    actions: [
      {
        label: '跨店复制',
        path: `${base}/campaigns/:id/copy`,
        fields: [storeField, text('name', '新活动名称')],
      },
    ],
  },
  groups: {
    title: '广告组',
    desc: '管理活动下的广告组、默认竞价与启停状态；金额按所属店铺原币种显示。',
    endpoint: `${base}/groups`,
    perm: 'ads:campaign',
    columns: [
      { key: 'name', label: '广告组名称', width: 240 },
      { key: 'campaign_id', label: '活动 ID' },
      { key: 'default_bid', label: '默认竞价', kind: 'money' },
      { key: 'status', label: '状态' },
    ],
    fields: [
      storeField,
      campaign,
      text('name', '广告组名称'),
      num('default_bid', '默认竞价', 0.5),
      choice('status', '状态', ['enabled', 'paused'], 'paused'),
    ],
  },
  targets: {
    title: '关键词与投放',
    desc: '管理关键词、ASIN、分类投放及否定词，支持匹配类型、批量启停和本地竞价调整；金额按所属店铺原币种显示。',
    endpoint: `${base}/targets`,
    perm: 'ads:keyword',
    batchActions: (ctx) =>
      ['enabled', 'paused'].map((status) => ({
        label: status === 'enabled' ? '批量启用' : '批量暂停',
        perm: 'ads:keyword:write',
        confirm:
          status === 'enabled' ? '确认启用所选投放？' : '确认暂停所选投放？',
        onClick: async (rows) => {
          await api.post(`${base}/targets/batch`, {
            ids: rows.map((row) => row.id),
            status,
          });
          ctx.setSelected([]);
          ctx.refetch();
        },
      })),
    exportable: true,
    columns: [
      { key: 'target', label: '关键词 / ASIN', width: 240 },
      { key: 'target_type', label: '投放类型' },
      { key: 'match_type', label: '匹配类型' },
      { key: 'bid', label: '竞价', kind: 'money' },
      { key: 'status', label: '状态' },
    ],
    fields: [
      storeField,
      campaign,
      group,
      text('target', '关键词 / ASIN'),
      choice(
        'target_type',
        '投放类型',
        ['keyword', 'product', 'category', 'negative'],
        'keyword',
      ),
      choice(
        'match_type',
        '匹配类型',
        ['exact', 'phrase', 'broad', 'auto'],
        'exact',
      ),
      num('bid', '竞价', 0.5),
      choice('status', '状态', ['enabled', 'paused', 'archived'], 'paused'),
    ],
  },
  report: {
    title: '广告报告',
    desc: '支持按活动、投放、搜索词、日期、小时、广告位和设备分析；汇总金额按汇率折算 CNY。',
    endpoint: `${base}/report`,
    perm: 'ads:report',
    readOnly: true,
    exportable: true,
    columns: reportColumns,
    search: [
      { name: 'from', label: '开始日期', type: 'date' },
      { name: 'to', label: '结束日期', type: 'date' },
      {
        name: 'group',
        label: '统计维度',
        type: 'select',
        options: [
          ['campaign', '活动'],
          ['ad_group', '广告组'],
          ['target', '投放'],
          ['search_term', '搜索词'],
          ['day', '日期'],
          ['hour', '小时'],
          ['placement', '广告位'],
          ['device', '设备'],
          ['ad_type', '广告类型'],
        ].map(([value, label]) => ({ value: value!, label })),
      },
    ],
    summary: [
      { key: 'spend', label: '花费(CNY)', kind: 'money' },
      { key: 'sales', label: '广告销售额(CNY)', kind: 'money' },
      { key: 'orders', label: '订单数', kind: 'number' },
      { key: 'acos', label: 'ACOS', kind: 'percent' },
    ],
  },
  analysis: {
    title: '广告四象限分析',
    desc: '按本地投放销售额和 ACOS 分析四象限，并同时显示曝光、点击和转化指标。',
    endpoint: `${base}/analysis`,
    perm: 'ads:report',
    readOnly: true,
    columns: [...reportColumns, { key: 'quadrant', label: '象限', width: 180 }],
  },
  research: {
    title: '搜索词与词根分析',
    desc: '从本地搜索词报告拆分词根并汇总花费与销售额；未接入实时 ABA 服务。',
    endpoint: `${base}/research`,
    perm: 'ads:research',
    readOnly: true,
    columns: [
      { key: 'name', label: '词根' },
      { key: 'clicks', label: '点击', kind: 'number' },
      { key: 'spend', label: '花费', kind: 'money' },
      { key: 'sales', label: '销售额', kind: 'money' },
      { key: 'orders', label: '订单数' },
      { key: 'acos', label: 'ACOS', kind: 'percent' },
    ],
  },
  library: {
    title: '关键词词库',
    desc: '保存关键词调研记录、搜索量及点击转化份额；演示种子和人工录入来源分别标记。',
    endpoint: `${base}/library`,
    perm: 'ads:library',
    columns: [
      { key: 'keyword', label: '关键词', width: 220 },
      { key: 'search_volume', label: '搜索量', kind: 'number' },
      { key: 'click_share', label: '点击份额', kind: 'percent' },
      { key: 'conversion_share', label: '转化份额', kind: 'percent' },
      { key: 'source', label: '来源' },
    ],
    fields: [
      storeField,
      text('keyword', '关键词'),
      num('search_volume', '搜索量'),
      { ...num('click_share', '点击份额（0—1）'), max: 1, precision: 4 },
      { ...num('conversion_share', '转化份额（0—1）'), max: 1, precision: 4 },
    ],
  },
  budgets: {
    title: '预算管理',
    desc: '按近七天实际广告花费提出参考预算，手动应用后只更新本地活动。',
    endpoint: `${base}/budgets`,
    perm: 'ads:budget',
    readOnly: true,
    columns: [
      { key: 'name', label: '活动名称', width: 240 },
      { key: 'daily_budget', label: '当前日预算', kind: 'money' },
      { key: 'weekly_spend', label: '近七天花费', kind: 'money' },
      { key: 'suggested_budget', label: '参考日预算', kind: 'money' },
      { key: 'currency', label: '币种' },
    ],
    actions: [
      {
        label: '调整预算',
        path: `${base}/budgets/:id/apply`,
        fields: [num('daily_budget', '新日预算')],
      },
    ],
  },
  rules: {
    title: '自动规则',
    desc: '按 ACOS、花费和转化等指标暂停投放或调整竞价，使用最小点击数与竞价上下限保护。',
    endpoint: `${base}/rules`,
    perm: 'ads:rule',
    columns: [
      { key: 'name', label: '规则名称', width: 240 },
      { key: 'metric', label: '指标' },
      { key: 'operator', label: '条件' },
      { key: 'threshold', label: '阈值' },
      { key: 'action', label: '动作' },
      { key: 'enabled', label: '已启用' },
    ],
    fields: ruleFields,
    actions: [
      {
        label: '运行本地规则',
        path: `${base}/rules/:id/run`,
        visible: (r) => r.enabled,
      },
    ],
  },
  'ai-manage': {
    title: '智能广告托管',
    desc: '使用透明规则自动管理本地广告。离线规则不冒称模型决策，模型建议可在 AI 助手生成。',
    endpoint: `${base}/rules`,
    params: { managed_by_ai: 1 },
    perm: 'ads:rule',
    columns: [
      { key: 'name', label: '规则名称', width: 240 },
      { key: 'metric', label: '指标' },
      { key: 'action', label: '动作' },
      { key: 'enabled', label: '启用' },
      { key: 'managed_by_ai', label: '托管规则' },
    ],
    fields: ruleFields,
    actions: [
      {
        label: '运行托管规则',
        path: `${base}/rules/:id/run`,
        visible: (r) => r.enabled,
      },
    ],
  },
  'rank-grabs': {
    title: '关键词抢位',
    desc: '按人工录入的观察排名和目标排名递增本地竞价，最高竞价受到限制；不会实时抓取或提交平台。',
    endpoint: `${base}/rank-grabs`,
    perm: 'ads:rank_grab',
    columns: [
      { key: 'name', label: '策略名称', width: 240 },
      { key: 'target_id', label: '投放 ID' },
      { key: 'desired_rank', label: '目标排名' },
      { key: 'observed_rank', label: '观察排名' },
      { key: 'max_bid', label: '最高竞价', kind: 'money' },
      { key: 'enabled', label: '启用' },
    ],
    fields: [
      storeField,
      text('name', '策略名称'),
      {
        name: 'target_id',
        label: '广告投放',
        type: 'remoteSelect',
        required: true,
        remote: { endpoint: `${base}/targets`, labelKey: ['target', 'id'] },
      },
      num('desired_rank', '目标排名', 3),
      num('observed_rank', '观察排名'),
      num('step_pct', '竞价递增比例', 0.1),
      num('max_bid', '最高竞价', 3),
      { name: 'enabled', label: '启用', type: 'switch', defaultValue: false },
    ],
    actions: [
      {
        label: '运行本地抢位',
        path: `${base}/rank-grabs/:id/run`,
        visible: (r) => r.enabled,
      },
    ],
  },
  logs: {
    title: '广告操作日志',
    desc: '记录本地规则、分时策略与抢位对投放的实际改动。',
    endpoint: `${base}/logs`,
    perm: 'ads:ad_log',
    readOnly: true,
    columns: [
      { key: 'object_type', label: '对象类型' },
      { key: 'object_id', label: '对象 ID' },
      { key: 'action', label: '动作' },
      { key: 'before_json', label: '修改前', width: 220 },
      { key: 'after_json', label: '修改后', width: 220 },
      { key: 'created_at', label: '时间', kind: 'date' },
    ],
  },
  audiences: {
    title: 'AMC 人群包',
    desc: '根据本地匿名事件构建九类人群，不会向 Amazon 上传或激活人群。',
    endpoint: `${base}/amc/audiences`,
    perm: 'ads:ai_manage',
    columns: [
      { key: 'name', label: '人群名称', width: 240 },
      { key: 'model', label: '模型', width: 200 },
      { key: 'people_count', label: '人数' },
      { key: 'status', label: '状态' },
      { key: 'mode', label: '模式' },
    ],
    fields: [
      storeField,
      text('name', '人群名称'),
      choice(
        'model',
        '人群模型',
        [
          'exposed_no_purchase',
          'clicked_no_purchase',
          'high_frequency',
          'purchased',
          'new_to_brand',
          'repeat_purchase',
          'sp_exposed',
          'sb_exposed',
          'sd_exposed',
        ],
        'exposed_no_purchase',
      ),
      num('min_events', '最低事件次数', 1),
    ],
    actions: [
      { label: '构建本地人群', path: `${base}/amc/audiences/:id/build` },
    ],
  },
};
export default function AdPages() {
  const key = useLocation().pathname.split('/').at(-1)!;
  return key === 'dashboard' ? (
    <Dashboard />
  ) : key === 'dayparting' ? (
    <Dayparting />
  ) : key === 'amc' ? (
    <Amc />
  ) : (
    <BusinessPage key={key} spec={specs[key]!} />
  );
}
function Dashboard() {
  const storeId = useUiStore((s) => s.storeId);
  const stores = useOptions('/api/system/stores/options');
  const q = useQuery({
    queryKey: ['ads-dashboard', storeId],
    queryFn: () =>
      loadDashboardReport((page) =>
        api.get('/api/ads/report', { group: 'day', pageSize: 200, page }),
      ),
  });
  const grouped = new Map<number, any[]>();
  for (const row of q.data?.items ?? [])
    grouped.set(row.store_id, [...(grouped.get(row.store_id) ?? []), row]);
  return (
    <PageContainer
      title="广告仪表盘"
      desc="总览金额按系统配置汇率折算CNY；各店铺趋势保留原币种，按日期完整显示。"
      loading={q.isLoading}
    >
      {q.error && (
        <Alert
          type="error"
          showIcon
          message={(q.error as Error).message}
          action={<Button onClick={() => void q.refetch()}>重试</Button>}
        />
      )}
      {q.data && (
        <div className="stat-grid" style={{ marginBottom: 16 }}>
          <StatCard
            label="广告花费（CNY）"
            value={<Money value={q.data.summary.spend} />}
          />
          <StatCard
            label="广告销售额（CNY）"
            value={<Money value={q.data.summary.sales} />}
          />
          <StatCard
            label="曝光"
            value={<Num value={q.data.summary.impressions} />}
          />
          <StatCard
            label="点击"
            value={<Num value={q.data.summary.clicks} />}
          />
          <StatCard label="ACOS" value={<Pct value={q.data.summary.acos} />} />
        </div>
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,480px),1fr))',
          gap: 16,
        }}
      >
        {[...grouped].map(([id, rows]) => {
          const ordered = [...rows].sort((a, b) =>
            a.name.localeCompare(b.name),
          );
          const store = stores.options.find((s) => s.value === id)?.raw;
          return (
            <ChartCard
              key={id}
              title={`${store?.name ?? `店铺 ${id}`} · ${ordered[0]?.currency ?? ''}`}
              loading={q.isLoading}
              option={{
                tooltip: { trigger: 'axis' },
                legend: { data: ['花费', '广告销售额'] },
                xAxis: {
                  type: 'category',
                  data: ordered.map((row) => row.name),
                },
                yAxis: { type: 'value' },
                series: [
                  {
                    type: 'bar',
                    name: '花费',
                    data: ordered.map((row) => row.spend),
                  },
                  {
                    type: 'line',
                    name: '广告销售额',
                    data: ordered.map((row) => row.sales),
                  },
                ],
              }}
            />
          );
        })}
      </div>
      {q.data && !grouped.size && (
        <Alert type="info" showIcon message="所选店铺暂无广告数据" />
      )}
    </PageContainer>
  );
}

function Dayparting() {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [revision, setRevision] = useState(0);
  const storeId = Form.useWatch('store_id', form);
  const stores = useOptions('/api/system/stores/options');
  const campaigns = useOptions('/api/ads/campaigns', {
    params: { store_id: storeId },
  });
  return (
    <>
      <PageContainer
        title="新建分时策略"
        desc="按 UTC 0—23 时设置基准竞价倍率；启用后每分钟自动检查，0 代表暂停。重复执行不叠加倍率，恢复时保留手动暂停。"
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={{ multipliers: Array(24).fill(1) }}
        >
          <Space wrap>
            <Form.Item
              name="store_id"
              label="店铺"
              rules={[{ required: true }]}
            >
              <Select
                style={{ width: 220 }}
                options={stores.options}
                onChange={() => form.setFieldValue('campaign_id', undefined)}
              />
            </Form.Item>
            <Form.Item
              name="campaign_id"
              label="广告活动"
              rules={[{ required: true }]}
            >
              <Select style={{ width: 260 }} options={campaigns.options} />
            </Form.Item>
            <Form.Item
              name="name"
              label="策略名称"
              rules={[{ required: true }]}
            >
              <Input style={{ width: 220 }} placeholder="输入策略名称" />
            </Form.Item>
          </Space>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(8,1fr)',
              gap: 8,
            }}
          >
            {Array.from({ length: 24 }, (_, hour) => (
              <Form.Item
                key={hour}
                name={['multipliers', hour]}
                label={`${hour}:00`}
              >
                <InputNumber min={0} max={5} step={0.1} />
              </Form.Item>
            ))}
          </div>
          <PermissionGate perm="ads:dayparting:write">
            <Button
              type="primary"
              onClick={async () => {
                try {
                  await api.post('/api/ads/dayparting', {
                    ...(await form.validateFields()),
                    enabled: false,
                  });
                  message.success('策略已保存，启用后自动按UTC小时执行');
                  setRevision((v) => v + 1);
                } catch (e) {
                  message.error((e as Error).message);
                }
              }}
            >
              保存策略
            </Button>
          </PermissionGate>
        </Form>
      </PageContainer>
      <BusinessPage
        key={revision}
        spec={{
          title: '分时策略',
          desc: '启用后每分钟自动检查UTC小时；也可手动执行指定小时进行模拟。',
          endpoint: `${base}/dayparting`,
          perm: 'ads:dayparting',
          disableCreate: true,
          columns: [
            { key: 'name', label: '策略名称' },
            { key: 'campaign_id', label: '活动 ID' },
            { key: 'enabled', label: '启用' },
          ],
          fields: [{ name: 'enabled', label: '启用', type: 'switch' }],
          actions: [
            {
              label: '执行指定小时',
              path: `${base}/dayparting/:id/run`,
              fields: [{ ...num('hour', 'UTC 小时（0—23）'), max: 23 }],
              visible: (r) => r.enabled,
            },
          ],
        }}
      />
    </>
  );
}
function Amc() {
  const stores = useOptions('/api/system/stores/options');
  const [store, setStore] = useState<number>();
  const [model, setModel] = useState('reach_frequency');
  return (
    <>
      <PageContainer
        title="AMC 事件分析"
        desc="请先选择店铺，再按该店铺原币种分析本地匿名模拟事件；支持六种模型，未连接 Amazon AMC。"
      >
        <Space>
          <Select
            placeholder="选择店铺"
            style={{ width: 240 }}
            options={stores.options}
            onChange={setStore}
          />
          <Select
            value={model}
            style={{ width: 220 }}
            onChange={setModel}
            options={[
              { value: 'reach_frequency', label: '触达频次' },
              { value: 'conversion_paths', label: '转化路径' },
              { value: 'time_to_convert', label: '转化时长' },
              { value: 'new_to_brand', label: '品牌新客' },
              { value: 'channel_overlap', label: '渠道重叠' },
              { value: 'last_touch', label: '末次触点' },
            ]}
          />
        </Space>
      </PageContainer>
      {store && (
        <BusinessPage
          key={`${store}-${model}`}
          spec={{
            title: '分析结果',
            desc: '转化路径和末次触点只使用首次购买前的触点；仅显示汇总统计，不暴露个人信息。',
            endpoint: `${base}/amc/report`,
            params: { store_id: store, model },
            perm: 'ads:amc',
            readOnly: true,
            columns: [
              { key: 'name', label: '分组' },
              { key: 'people', label: '人数' },
              { key: 'purchases', label: '购买次数' },
              { key: 'revenue', label: '销售额', kind: 'money' },
              { key: 'conversion', label: '转化率', kind: 'percent' },
            ],
          }}
        />
      )}
    </>
  );
}
