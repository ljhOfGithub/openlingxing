import { useState } from 'react';
import { App, Button, Card, Form, Input, Modal, Select, Space, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { PlusOutlined, SendOutlined } from '@ant-design/icons';
import { PageContainer } from '../../components/PageContainer.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { JsonView } from '../../components/DetailDrawer.tsx';
import { DateTime } from '../../components/format.tsx';
import { useGet, useListQuery } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { PERMISSIONS } from '@shared/permissions';

interface ApiKeyRow {
  id: number;
  name: string;
  key_prefix: string;
  key_hint: string;
  scopes: string[];
  expires_at: string | null;
  last_used_at: string | null;
  is_active: boolean;
  created_at: string;
}

interface WebhookRow {
  id: number;
  name: string;
  url: string;
  events: string[];
  secret: string | null;
  is_active: boolean;
  failure_count: number;
  last_delivery_at: string | null;
  last_status: string | null;
  last_response: string | null;
}

const scopeOptions = PERMISSIONS.flatMap((m) => m.resources.map((r) => ({ value: `${m.module}:${r.resource}:read`, label: `${m.label} / ${r.label}（只读）` })));

export default function OpenApiPage() {
  return (
    <PageContainer title="开放平台" desc="通过 API Key 调用 openlingxing REST API；通过 Webhook 订阅业务事件">
      <Card size="small" styles={{ body: { padding: 0 } }}>
        <Tabs
          items={[
            { key: 'keys', label: 'API Key', children: <ApiKeys /> },
            { key: 'webhooks', label: 'Webhook', children: <Webhooks /> },
            {
              key: 'docs',
              label: '接入说明',
              children: (
                <Space direction="vertical" style={{ width: '100%' }}>
                  <Typography.Paragraph>
                    所有接口位于 <code>/api/*</code>，返回 <code>{`{ ok, data }`}</code> 信封；错误时 <code>ok=false</code> 并带 <code>error.code</code>。列表接口支持 <code>page / pageSize / sort（-字段 表示倒序）</code>，
                    导出加 <code>?export=1&format=csv|xlsx</code>。
                  </Typography.Paragraph>
                  <pre className="mono">{`# 请求头
X-Api-Key: ol_xxxxxxxx            # 或 Authorization: Bearer ol_xxxxxxxx

# 示例：查询采购单
curl -H "X-Api-Key: $OLX_KEY" "http://localhost:8787/api/purchase/orders?status=approved&pageSize=20"

# Webhook 签名校验（配置了 secret 时）
signature = "sha256=" + HMAC_SHA256(secret, timestamp + "." + rawBody)
请求头：X-OLX-Signature / X-OLX-Timestamp / X-OLX-Event`}</pre>
                </Space>
              ),
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
}

function ApiKeys() {
  const list = useListQuery<ApiKeyRow>('/api/system/open/api-keys', { defaultSort: '-id' });
  const { message, modal } = App.useApp();
  const [form] = Form.useForm<{ name: string; scopes: string[]; expiresInDays?: number }>();
  const [open, setOpen] = useState(false);

  const create = async () => {
    const values = await form.validateFields();
    const res = await api.post<ApiKeyRow & { key: string }>('/api/system/open/api-keys', { ...values, expiresInDays: values.expiresInDays ?? null });
    setOpen(false);
    modal.success({
      title: 'API Key 已创建',
      content: (
        <div>
          <p>请立即复制保存，密钥只会显示一次：</p>
          <pre className="mono" style={{ background: '#f8fafc', padding: 10, borderRadius: 6 }}>{res.key}</pre>
        </div>
      ),
    });
    list.refetch();
  };

  const toggle = async (row: ApiKeyRow) => {
    await api.put(`/api/system/open/api-keys/${row.id}`, { is_active: !row.is_active });
    message.success(row.is_active ? '已禁用' : '已启用');
    list.refetch();
  };

  return (
    <>
      <div className="table-toolbar">
        <span className="muted">API Key 以创建者身份调用接口；不勾选权限范围时继承创建者的全部权限</span>
        <PermissionGate perm="system:openapi:write">
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setOpen(true); }}>
            创建 API Key
          </Button>
        </PermissionGate>
      </div>
      <Table<ApiKeyRow>
        rowKey="id"
        size="small"
        dataSource={list.items}
        loading={list.isLoading}
        pagination={{ pageSize: 20, size: 'small' }}
        columns={[
          { title: '名称', dataIndex: 'name' },
          { title: 'Key', dataIndex: 'key_hint', render: (v: string) => <span className="mono">{v}</span> },
          { title: '权限范围', dataIndex: 'scopes', render: (v: string[]) => (v.length ? (<span>{v.slice(0, 3).map((s) => <Tag key={s}>{s}</Tag>)}{v.length > 3 ? <Tag key="more">+{v.length - 3}</Tag> : null}</span>) : <Tag color="blue">继承创建者全部权限</Tag>) },
          { title: '最近使用', dataIndex: 'last_used_at', width: 150, render: (v: string) => <DateTime value={v} /> },
          { title: '过期时间', dataIndex: 'expires_at', width: 120, render: (v: string | null) => v?.slice(0, 10) ?? '永不过期' },
          { title: '状态', dataIndex: 'is_active', width: 80, render: (v: boolean) => (v ? <Tag color="green">启用</Tag> : <Tag>禁用</Tag>) },
          {
            title: '操作',
            key: 'actions',
            width: 140,
            render: (_: unknown, row) => (
              <Space size={4}>
                <Button size="small" type="link" onClick={() => void toggle(row)}>
                  {row.is_active ? '禁用' : '启用'}
                </Button>
                <Button size="small" type="link" danger onClick={() => modal.confirm({ title: `删除 API Key「${row.name}」？`, okButtonProps: { danger: true }, onOk: async () => { await api.delete(`/api/system/open/api-keys/${row.id}`); list.refetch(); } })}>
                  删除
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <Modal open={open} onCancel={() => setOpen(false)} onOk={create} okText="创建" cancelText="取消" title="创建 API Key" destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }} initialValues={{ scopes: [] }}>
          <Form.Item name="name" label="名称" rules={[{ required: true }]} help="例如：BI 看板 / WMS 对接">
            <Input />
          </Form.Item>
          <Form.Item name="scopes" label="权限范围" help="默认继承你的全部权限；按需收窄为只读">
            <Select mode="multiple" allowClear options={scopeOptions} optionFilterProp="label" placeholder="留空 = 继承创建者权限" />
          </Form.Item>
          <Form.Item name="expiresInDays" label="有效期（天）">
            <Select allowClear options={[{ value: 30, label: '30 天' }, { value: 90, label: '90 天' }, { value: 365, label: '365 天' }]} placeholder="永不过期" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function Webhooks() {
  const list = useListQuery<WebhookRow>('/api/system/open/webhooks', { defaultSort: '-id' });
  const events = useGet<string[]>('/api/system/open/events');
  const { message } = App.useApp();
  const [form] = Form.useForm<{ name: string; url: string; events: string[]; secret?: string }>();
  const [open, setOpen] = useState(false);

  const create = async () => {
    const values = await form.validateFields();
    await api.post('/api/system/open/webhooks', { ...values, secret: values.secret || null });
    message.success('Webhook 已创建');
    setOpen(false);
    list.refetch();
  };

  const test = async (row: WebhookRow) => {
    const res = await api.post<{ status: string; message: string }>(`/api/system/open/webhooks/${row.id}/test`);
    if (res.status === 'success') message.success('测试投递成功');
    else message.warning(`测试投递失败：${res.message}`);
    list.refetch();
  };

  return (
    <>
      <div className="table-toolbar">
        <span className="muted">事件以 POST JSON 投递到你的地址，失败会记录在下方</span>
        <PermissionGate perm="system:openapi:write">
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setOpen(true); }}>
            新建 Webhook
          </Button>
        </PermissionGate>
      </div>
      <Table<WebhookRow>
        rowKey="id"
        size="small"
        dataSource={list.items}
        loading={list.isLoading}
        pagination={{ pageSize: 20, size: 'small' }}
        columns={[
          { title: '名称', dataIndex: 'name', width: 160 },
          { title: 'URL', dataIndex: 'url', ellipsis: true, render: (v: string) => <span className="mono">{v}</span> },
          { title: '事件', dataIndex: 'events', width: 240, render: (v: string[]) => v.map((e) => <Tag key={e}>{e}</Tag>) },
          { title: '状态', dataIndex: 'is_active', width: 80, render: (v: boolean) => (v ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
          { title: '最近投递', key: 'last', width: 200, render: (_: unknown, r: WebhookRow) => (<div><DateTime value={r.last_delivery_at} /><div className="muted" style={{ fontSize: 11 }}>{r.last_status === 'success' ? '成功' : r.last_status === 'failed' ? `失败 ×${r.failure_count}：${r.last_response}` : '尚未投递'}</div></div>) },
          {
            title: '操作',
            key: 'actions',
            width: 160,
            render: (_: unknown, row) => (
              <Space size={4}>
                <Tooltip title="发送一条测试事件">
                  <Button size="small" icon={<SendOutlined />} onClick={() => void test(row)}>
                    测试
                  </Button>
                </Tooltip>
                <Button size="small" type="link" danger onClick={() => api.delete(`/api/system/open/webhooks/${row.id}`).then(() => list.refetch())}>
                  删除
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <Modal open={open} onCancel={() => setOpen(false)} onOk={create} okText="创建" cancelText="取消" title="新建 Webhook" destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }} initialValues={{ events: [] }}>
          <Form.Item name="name" label="名称" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="url" label="接收地址" rules={[{ required: true }, { type: 'url', message: '请输入合法 URL' }]}>
            <Input placeholder="https://example.com/hooks/openlingxing" />
          </Form.Item>
          <Form.Item name="events" label="订阅事件" rules={[{ required: true, message: '至少选择一个事件' }]}>
            <Select mode="multiple" options={(events.data ?? []).map((e) => ({ value: e, label: e }))} />
          </Form.Item>
          <Form.Item name="secret" label="签名密钥（可选）">
            <Input.Password placeholder="用于 X-OLX-Signature HMAC-SHA256 签名" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
