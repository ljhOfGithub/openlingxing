import { useState } from 'react';
import { App, Button, Space, Table, Tabs, Tag, Tooltip } from 'antd';
import { LinkOutlined, ReloadOutlined, SyncOutlined } from '@ant-design/icons';
import { ResourcePage, type ResourceContext } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { DateTime } from '../../components/format.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useGet } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { PLATFORMS, FULFILLMENT_MODES } from '@shared/platforms';
import { MARKETPLACES } from '@shared/marketplaces';

interface StoreRow {
  id: number;
  name: string;
  code: string | null;
  platform: string;
  marketplace: string;
  seller_id: string | null;
  seller_name: string | null;
  region: string;
  currency: string;
  status: string;
  auth_status: string;
  authorized_at: string | null;
  token_expires_at: string | null;
  email_bound: boolean;
  ads_authorized: boolean;
  owner_name: string | null;
  listings_count: number;
  orders_count: number;
  notes: string | null;
  created_at: string;
}

interface SyncLog {
  id: number;
  task: string;
  status: string;
  message: string;
  records: number;
  started_at: string;
  triggered_by: string;
}

const authColor: Record<string, string> = { connected: 'green', pending: 'orange', expired: 'red', revoked: 'default' };
const authLabel: Record<string, string> = { connected: '已授权', pending: '待授权', expired: '已过期', revoked: '已取消' };

const searchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: '店铺名 / 编码 / Seller ID' },
  { name: 'platform', label: '平台', type: 'select', options: PLATFORMS.map((p) => ({ value: p.code, label: p.name })) },
  { name: 'marketplace', label: '站点', type: 'select', options: MARKETPLACES.map((m) => ({ value: m.code, label: `${m.name} (${m.code})` })) },
  { name: 'auth_status', label: '授权状态', type: 'select', options: Object.keys(authLabel).map((v) => ({ value: v, label: authLabel[v]! })) },
  { name: 'status', label: '启用状态', type: 'select', options: [{ value: 'active', label: '启用' }, { value: 'disabled', label: '停用' }] },
];

const formFields: FieldDef[] = [
  { name: 'name', label: '店铺名称', type: 'text', required: true },
  { name: 'code', label: '店铺编码', type: 'text', help: '如 US-FLAG' },
  { name: 'platform', label: '平台', type: 'select', options: PLATFORMS.map((p) => ({ value: p.code, label: `${p.name} (${p.nameEn})` })), required: true },
  { name: 'marketplace', label: '站点', type: 'select', options: MARKETPLACES.map((m) => ({ value: m.code, label: `${m.name} / ${m.currency}` })), required: true },
  { name: 'seller_id', label: 'Seller ID / 店铺 ID', type: 'text', required: true, help: '亚马逊为 Merchant Token，其他平台为店铺 ID' },
  { name: 'seller_name', label: '卖家显示名', type: 'text' },
  { name: 'owner_id', label: '负责人', type: 'user' },
  { name: 'notes', label: '备注', type: 'textarea', span: 24 },
];

export default function StoresPage() {
  const { message, modal } = App.useApp();
  const platforms = useGet<typeof PLATFORMS>('/api/system/stores/platforms');

  const authorize = (row: StoreRow, ctx: ResourceContext<StoreRow>) =>
    modal.confirm({
      title: `授权店铺「${row.name}」`,
      content: (
        <div>
          将跳转到 {platforms.data?.find((p) => p.code === row.platform)?.name ?? row.platform} 完成 OAuth 授权，授权后系统开始同步订单、Listing、库存与结算数据。
          <div className="muted" style={{ marginTop: 6 }}>当前为内置演示连接器：点击确认后立即完成授权，并在一年后过期。</div>
        </div>
      ),
      okText: '去授权',
      cancelText: '取消',
      onOk: async () => {
        await api.post(`/api/system/stores/${row.id}/authorize`, { ads: true, email: true });
        message.success('授权成功');
        ctx.refetch();
      },
    });

  const sync = async (row: StoreRow, ctx: ResourceContext<StoreRow>) => {
    const res = await api.post<Array<{ task: string; status: string; message?: string; records?: number }>>(`/api/system/stores/${row.id}/sync`, { tasks: ['orders', 'listings', 'ads', 'settlements', 'inventory', 'messages'] });
    const okCount = res.filter((r) => r.status === 'success').length;
    message.success(`同步完成：${okCount}/${res.length} 个任务成功`);
    ctx.refetch();
  };

  const columns = [
    { title: 'ID', dataIndex: 'id', width: 60 },
    {
      title: '店铺',
      dataIndex: 'name',
      width: 220,
      render: (v: string, r: StoreRow) => (
        <div>
          <b>{v}</b>
          <div className="muted" style={{ fontSize: 11 }}>
            {r.code} · {r.seller_id}
          </div>
        </div>
      ),
    },
    { title: '平台 / 站点', key: 'platform', width: 180, render: (_: unknown, r: StoreRow) => (<span>{platforms.data?.find((p) => p.code === r.platform)?.name ?? r.platform} <Tag bordered={false} style={{ marginLeft: 4 }}>{r.marketplace}</Tag></span>) },
    { title: '币种', dataIndex: 'currency', width: 80 },
    {
      title: '授权',
      key: 'auth',
      width: 200,
      render: (_: unknown, r: StoreRow) => (
        <Space direction="vertical" size={2}>
          <span><Tag color={authColor[r.auth_status] ?? 'default'}>{authLabel[r.auth_status] ?? r.auth_status}</Tag><span className="muted">到期 {r.token_expires_at?.slice(0, 10) ?? '-'}</span></span>
          <Space size={4}>
            <Tag bordered={false} color={r.email_bound ? 'blue' : 'default'}>邮件</Tag>
            <Tag bordered={false} color={r.ads_authorized ? 'purple' : 'default'}>广告</Tag>
            <span className="muted" style={{ fontSize: 11 }}>{FULFILLMENT_MODES[r.platform === 'temu' ? 'SEMI' : 'FBA']?.label}</span>
          </Space>
        </Space>
      ),
    },
    { title: 'Listing', dataIndex: 'listings_count', width: 80, align: 'right' as const },
    { title: '订单', dataIndex: 'orders_count', width: 90, align: 'right' as const },
    { title: '负责人', dataIndex: 'owner_name', width: 100, render: (v: string | null) => v ?? '-' },
    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => (v === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
  ];

  return (
    <ResourcePage<StoreRow>
      title="平台与店铺"
      desc="已授权的亚马逊站点与多平台店铺；店铺是数据权限的主维度"
      endpoint="/api/system/stores"
      perm="platform:store:read"
      writePerm="platform:store:write"
      columns={columns}
      searchFields={searchFields}
      formFields={formFields}
      defaultSort="id"
      exportName="stores"
      hideDefaultActions
      actionsColumnWidth={260}
      transformSubmit={(body) => {
        const b = body as Record<string, unknown> & { email?: boolean; ads?: boolean };
        delete b.email;
        delete b.ads;
        return b;
      }}
      rowActions={(row, ctx) => [
        { label: '编辑', perm: 'platform:store:write', onClick: () => ctx.openEdit(row) },
        { label: row.auth_status === 'connected' ? '重新授权' : '授权', perm: 'platform:store:write', onClick: () => authorize(row, ctx) },
        { label: '立即同步', perm: 'platform:sync:write', confirm: `从 ${row.name} 拉取最新数据？`, onClick: () => sync(row, ctx) },
        {
          label: row.status === 'active' ? '停用' : '启用',
          perm: 'platform:store:write',
          confirm: row.status === 'active' ? '停用后该店铺数据不再更新，确认？' : false,
          onClick: async () => {
            await api.put(`/api/system/stores/${row.id}`, { status: row.status === 'active' ? 'disabled' : 'active' });
            ctx.refetch();
          },
        },
        { label: '删除', danger: true, perm: 'platform:store:write', confirm: '仅可删除没有 Listing/订单的店铺，确认？', onClick: () => ctx.remove(row) },
      ]}
      stats={(summary) => {
        const s = (summary ?? {}) as Record<string, number>;
        return (
          <div className="stat-grid" style={{ marginBottom: 12 }}>
            <Stat label="店铺总数" value={s.total ?? 0} />
            <Stat label="已授权" value={Object.entries(s).filter(([k]) => k.endsWith('_connected')).reduce((a, [, v]) => a + v, 0)} color="#16a34a" />
            <Stat label="待授权 / 过期" value={Object.entries(s).filter(([k]) => !k.endsWith('_connected') && k !== 'total').reduce((a, [, v]) => a + v, 0)} color="#f97316" />
            <Stat label="停用" value={Object.entries(s).filter(([k]) => k.startsWith('disabled')).reduce((a, [, v]) => a + v, 0)} color="#94a3b8" />
          </div>
        );
      }}
      detail={(row, ctx) => <StoreDetail row={row} onSync={() => void sync(row, ctx)} />}
      detailTitle={(row) => row.name}
    />
  );
}

function Stat({ label, value, color = '#2563eb' }: { label: string; value: number; color?: string }) {
  return (
    <div className="stat-card">
      <div className="accent" style={{ background: color }} />
      <div className="label">{label}</div>
      <div className="value">{value}</div>
    </div>
  );
}

function StoreDetail({ row, onSync }: { row: StoreRow; onSync: () => void }) {
  const logs = useGet<SyncLog[]>(`/api/system/stores/${row.id}/sync-logs`);
  const { message, modal } = App.useApp();
  return (
    <div>
      <DescriptionList
        column={2}
        items={[
          { label: '店铺编码', value: row.code },
          { label: '平台', value: row.platform },
          { label: '站点 / 币种', value: `${row.marketplace} / ${row.currency}` },
          { label: 'Seller ID', value: <span className="mono">{row.seller_id}</span> },
          { label: '卖家名', value: row.seller_name },
          { label: '负责人', value: row.owner_name },
          { label: '授权状态', value: <Tag color={authColor[row.auth_status]}>{authLabel[row.auth_status] ?? row.auth_status}</Tag> },
          { label: '授权时间', value: <DateTime value={row.authorized_at} /> },
          { label: '邮件授权', value: row.email_bound ? <Tag color="blue">已授权</Tag> : <Tag>未授权</Tag> },
          { label: '广告授权', value: row.ads_authorized ? <Tag color="purple">已授权</Tag> : <Tag>未授权</Tag> },
          { label: 'Listing 数', value: row.listings_count },
          { label: '订单数', value: row.orders_count },
          { label: '备注', value: row.notes, span: 2 },
        ]}
      />
      <Space style={{ margin: '12px 0' }}>
        <PermissionGate perm="platform:sync:write">
          <Button icon={<SyncOutlined />} onClick={onSync}>
            立即同步
          </Button>
        </PermissionGate>
        <PermissionGate perm="platform:store:write">
          <Button icon={<LinkOutlined />} onClick={() => modal.confirm({ title: '重新授权该店铺？', onOk: async () => { await api.post(`/api/system/stores/${row.id}/authorize`); message.success('已重新授权'); } })}>
            重新授权
          </Button>
        </PermissionGate>
      </Space>
      <div className="page-head" style={{ marginTop: 8 }}>
        <h2 style={{ fontSize: 14 }}>同步日志</h2>
        <Tooltip title="刷新">
          <Button size="small" icon={<ReloadOutlined />} onClick={() => logs.refetch()} />
        </Tooltip>
      </div>
      <Table<SyncLog>
        rowKey="id"
        size="small"
        dataSource={logs.data ?? []}
        loading={logs.isLoading}
        pagination={{ pageSize: 10, size: 'small' }}
        columns={[
          { title: '任务', dataIndex: 'task', width: 110, render: (v: string) => <Tag bordered={false}>{v}</Tag> },
          { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => <Tag color={v === 'success' ? 'green' : 'red'}>{v === 'success' ? '成功' : '失败'}</Tag> },
          { title: '消息', dataIndex: 'message', ellipsis: true },
          { title: '记录数', dataIndex: 'records', width: 80, align: 'right' },
          { title: '开始时间', dataIndex: 'started_at', width: 150, render: (v: string) => <DateTime value={v} /> },
          { title: '触发', dataIndex: 'triggered_by', width: 100 },
        ]}
      />
    </div>
  );
}
