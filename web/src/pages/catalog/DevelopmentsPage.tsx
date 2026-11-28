import { useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Badge, Button, Card, Modal, Progress, Space, Table, Tabs, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ArrowRightOutlined, PlusOutlined } from '@ant-design/icons';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import { Money, Pct } from '../../components/format.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useGet } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';

interface DevRow {
  id: number;
  title: string;
  status: string;
  priority: 'low' | 'medium' | 'high';
  owner_id: number | null;
  owner_name: string | null;
  category_name: string | null;
  target_marketplaces: string[];
  target_price: number | null;
  estimated_cost: number | null;
  expected_margin: number | null;
  expected_monthly_units: number | null;
  launch_date: string | null;
  source_url: string | null;
  competitor_asins: string[];
  milestones: Array<{ key: string; label: string; done: boolean; date: string }>;
  score: number | null;
  notes: string | null;
  sku_id: number | null;
}

const STAGES = ['idea', 'research', 'sample', 'pricing', 'launch', 'archived'] as const;
const STAGE_LABEL: Record<string, string> = { idea: '选品立项', research: '市场调研', sample: '打样测评', pricing: '定价核算', launch: '上架开售', archived: '已归档' };
const PRIORITY_COLOR: Record<string, string> = { high: 'red', medium: 'orange', low: 'default' };

const searchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: '项目名称 / 备注' },
  { name: 'owner_id', label: '负责人', type: 'remoteSelect', remote: { endpoint: '/api/system/users/options', valueKey: 'id', labelKey: ['name', 'username'] } },
  { name: 'priority', label: '优先级', type: 'select', options: [{ value: 'high', label: '高' }, { value: 'medium', label: '中' }, { value: 'low', label: '低' }] },
];

const formFields: FieldDef[] = [
  { name: 'title', label: '项目名称', type: 'text', required: true, span: 16 },
  { name: 'priority', label: '优先级', type: 'select', options: [{ value: 'high', label: '高' }, { value: 'medium', label: '中' }, { value: 'low', label: '低' }], defaultValue: 'medium', span: 8 },
  { name: 'owner_id', label: '负责人', type: 'user' },
  { name: 'category_id', label: '分类', type: 'remoteSelect', remote: { endpoint: '/api/catalog/categories/options' } },
  { name: 'target_price', label: '目标售价（USD）', type: 'number', min: 0, precision: 2 },
  { name: 'estimated_cost', label: '预估成本（CNY）', type: 'number', min: 0, precision: 2 },
  { name: 'expected_monthly_units', label: '预期月销量', type: 'number', min: 0 },
  { name: 'launch_date', label: '计划上架日期', type: 'date' },
  { name: 'target_marketplaces', label: '目标站点（逗号分隔）', type: 'tags', help: '如 US, DE, UK' },
  { name: 'competitor_asins', label: '竞品 ASIN（逗号分隔）', type: 'tags' },
  { name: 'source_url', label: '货源 / 参考链接', type: 'text', span: 24 },
  { name: 'notes', label: '备注', type: 'textarea', span: 24 },
];

function nextStageLabel(status: string): string {
  const idx = STAGES.indexOf(status as (typeof STAGES)[number]);
  return STAGE_LABEL[STAGES[Math.min(idx + 1, STAGES.length - 1)] ?? 'archived'] ?? '';
}

export default function DevelopmentsPage() {
  return (
    <ResourcePage<DevRow>
      title="新品开发"
      desc="选品 → 调研 → 打样 → 定价 → 上架 的开发流水线；可一键由项目创建产品与首个 SKU"
      endpoint="/api/catalog/developments"
      perm="supply:product_dev:read"
      writePerm="supply:product_dev:write"
      columns={[
        { title: '项目', dataIndex: 'title', render: (v: string, r: DevRow) => (<div><div style={{ fontWeight: 500 }}>{v}</div><div className="muted" style={{ fontSize: 11 }}>{r.category_name ?? '-'} · 负责人 {r.owner_name ?? '-'}</div></div>) },
        { title: '阶段', dataIndex: 'status', width: 100, render: (v: string) => <Tag color={v === 'launch' ? 'green' : v === 'archived' ? 'default' : 'blue'}>{STAGE_LABEL[v] ?? v}</Tag> },
        { title: '优先级', dataIndex: 'priority', width: 80, render: (v: string) => <Tag color={PRIORITY_COLOR[v]}>{v}</Tag> },
        { title: '目标售价', dataIndex: 'target_price', width: 100, align: 'right', render: (v: number | null) => (v ? <Money value={v} currency="USD" /> : '-') },
        { title: '预估成本', dataIndex: 'estimated_cost', width: 100, align: 'right', render: (v: number | null) => (v ? <Money value={v} /> : '-') },
        { title: '预期毛利率', dataIndex: 'expected_margin', width: 100, align: 'right', sorter: true, render: (v: number | null) => <Pct value={v} /> },
        { title: '月销量', dataIndex: 'expected_monthly_units', width: 90, align: 'right', sorter: true },
        { title: '评分', dataIndex: 'score', width: 140, render: (v: number | null) => (v !== null ? <Progress percent={v} size="small" strokeColor={v >= 75 ? '#16a34a' : v >= 60 ? '#f97316' : '#94a3b8'} format={(p) => `${p}`} /> : '-') },
        { title: '计划上架', dataIndex: 'launch_date', width: 110, render: (v: string | null) => v ?? '-' },
      ]}
      searchFields={searchFields}
      formFields={formFields}
      defaultSort="-id"
      exportName="product-developments"
      hideDefaultActions
      actionsColumnWidth={200}
      rowActions={(row, ctx) => [
        { label: '详情', onClick: () => ctx.openDetail(row) },
        { label: '编辑', perm: 'supply:product_dev:write', onClick: () => ctx.openEdit(row) },
        {
          label: row.status === 'launch' ? '创建产品' : '推进阶段',
          perm: 'supply:product_dev:write',
          hidden: row.status === 'archived',
          confirm: row.status === 'launch' ? '将该项目创建为产品（SPU）并生成首个 SKU？' : `推进到「${nextStageLabel(row.status)}」？`,
          onClick: async () => {
            await api.post(`/api/catalog/developments/${row.id}/transition`, { createProduct: row.status === 'launch' });
            ctx.refetch();
          },
        },
        { label: '删除', danger: true, perm: 'supply:product_dev:write', confirm: `删除项目「${row.title}」？`, onClick: () => ctx.remove(row) },
      ]}
      stats={(summary) => {
        const pipeline = ((summary ?? {}) as { pipeline?: Array<{ status: string; n: number }> }).pipeline ?? [];
        return <Pipeline pipeline={pipeline} />;
      }}
      detail={(row) => (
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <DescriptionList
            column={3}
            items={[
              { label: '阶段', value: <Tag color="blue">{STAGE_LABEL[row.status]}</Tag> },
              { label: '优先级', value: <Tag color={PRIORITY_COLOR[row.priority]}>{row.priority}</Tag> },
              { label: '负责人', value: row.owner_name },
              { label: '目标站点', value: row.target_marketplaces?.map((m) => <Tag key={m}>{m}</Tag>) },
              { label: '目标售价', value: row.target_price ? <Money value={row.target_price} currency="USD" /> : '-' },
              { label: '预估成本', value: row.estimated_cost ? <Money value={row.estimated_cost} /> : '-' },
              { label: '预期毛利率', value: <Pct value={row.expected_margin} /> },
              { label: '预期月销量', value: row.expected_monthly_units },
              { label: '计划上架', value: row.launch_date },
              { label: '竞品 ASIN', value: row.competitor_asins?.map((a) => <Tag key={a} className="mono">{a}</Tag>), span: 2 },
              { label: '来源', value: row.source_url ? <a href={row.source_url} target="_blank" rel="noreferrer">{row.source_url}</a> : '-' },
              { label: '备注', value: row.notes, span: 3 },
            ]}
          />
          <Card size="small" title="里程碑" styles={{ body: { padding: 12 } }}>
            <Space wrap>
              {row.milestones?.map((m, i) => (
                <Space key={m.key}>
                  <Badge status={m.done ? 'success' : i === row.milestones.findIndex((x) => !x.done) ? 'processing' : 'default'} text={`${m.label} · ${m.date}`} />
                  {i < row.milestones.length - 1 && <ArrowRightOutlined style={{ color: '#cbd5e1' }} />}
                </Space>
              ))}
            </Space>
          </Card>
          {row.sku_id && (
            <Link to="/catalog/skus">
              <Button>查看已创建的 SKU</Button>
            </Link>
          )}
        </Space>
      )}
      detailTitle={(row) => row.title}
    />
  );
}

function Pipeline({ pipeline }: { pipeline: Array<{ status: string; n: number }> }) {
  const counts = Object.fromEntries(pipeline.map((p) => [p.status, p.n]));
  return (
    <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
      {STAGES.filter((s) => s !== 'archived').map((s, i) => (
        <Space key={s}>
          <Card size="small" style={{ minWidth: 120, borderColor: '#eef1f6' }} styles={{ body: { padding: '8px 12px' } }}>
            <div className="muted">{STAGE_LABEL[s]}</div>
            <div style={{ fontSize: 22, fontWeight: 600 }}>{counts[s] ?? 0}</div>
          </Card>
          {i < STAGES.length - 2 && <ArrowRightOutlined style={{ alignSelf: 'center', color: '#cbd5e1' }} />}
        </Space>
      ))}
    </div>
  );
}
