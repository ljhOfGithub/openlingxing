import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Switch, Table, Tabs, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import { PageContainer } from '../../components/PageContainer.tsx';
import { DataTable } from '../../components/DataTable.tsx';
import { useListQuery, useOptions } from '../../api/hooks.ts';
import { Money, Num } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { api } from '../../api/client.ts';
import { WAREHOUSE_TYPES, dictOptions } from '@shared/dicts/inventory';

interface WarehouseRow {
  id: number;
  code: string;
  name: string;
  type: string;
  provider: string | null;
  country: string | null;
  currency: string;
  address: string | null;
  contact: string | null;
  phone: string | null;
  is_default: boolean;
  status: string;
  capacity: number | null;
  notes: string | null;
  sku_count: number;
  qty: number;
  location_count: number;
  value_fifo: number;
}

interface LocationRow {
  id: number;
  warehouse_id: number;
  warehouse_name: string;
  code: string;
  zone: string | null;
  capacity: number;
  status: string;
}

type WarehouseForm = { id?: number } & Record<string, unknown>;

export default function WarehousesPage() {
  return (
    <PageContainer title="仓库列表" desc="本地仓、海外仓、FBA/AWD 汇总仓与平台仓；库存查询、单据与库位都在这里维护">
      <Tabs
        items={[
          { key: 'warehouses', label: '仓库', children: <WarehousesTab /> },
          { key: 'locations', label: '库位管理', children: <LocationsTab /> },
        ]}
      />
    </PageContainer>
  );
}

function WarehousesTab() {
  const list = useListQuery<WarehouseRow>('/api/inventory/warehouses', { defaultSort: 'id' });
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState<WarehouseForm | null>(null);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const openForm = (row?: object) => {
    setEditing((row as WarehouseForm | undefined) ?? null);
    form.resetFields();
    form.setFieldsValue((row ?? { type: 'local', currency: 'CNY', status: 'active', is_default: false }) as Parameters<typeof form.setFieldsValue>[0]);
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing?.id) await api.put(`/api/inventory/warehouses/${editing.id}`, values);
      else await api.post('/api/inventory/warehouses', values);
      message.success('已保存');
      setOpen(false);
      list.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnType<WarehouseRow>[] = [
    { title: '编码', dataIndex: 'code', width: 110, render: (v: string, r: WarehouseRow) => (<span className="mono">{v}{r.is_default ? <Tag color="blue" style={{ marginLeft: 6 }}>默认</Tag> : null}</span>) },
    { title: '名称', dataIndex: 'name', render: (v: string, r: WarehouseRow) => (<div><div>{v}</div><div className="muted" style={{ fontSize: 11 }}>{[r.provider, r.country, r.address].filter(Boolean).join(' · ')}</div></div>) },
    { title: '类型', dataIndex: 'type', width: 110, render: (v: string) => <StatusTag dict={WAREHOUSE_TYPES} value={v} /> },
    { title: '币种', dataIndex: 'currency', width: 70 },
    { title: 'SKU 数', dataIndex: 'sku_count', width: 80, align: 'right' },
    { title: '库存数量', dataIndex: 'qty', width: 100, align: 'right', render: (v: number) => <Num value={v} /> },
    { title: '货值 (FIFO)', dataIndex: 'value_fifo', width: 130, align: 'right', render: (v: number) => <Money value={v} /> },
    { title: '库位数', dataIndex: 'location_count', width: 70, align: 'right' },
    { title: '容量', dataIndex: 'capacity', width: 80, align: 'right', render: (v: number | null) => v ?? '-' },
    { title: '联系人', key: 'contact', width: 150, render: (_: unknown, r: WarehouseRow) => (r.contact ? `${r.contact} ${r.phone ?? ''}` : '-') },
    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => (v === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
    {
      title: '操作',
      key: 'actions',
      width: 140,
      render: (_: unknown, row: WarehouseRow) => (
        <PermissionGate perm="supply:warehouse:write">
          <Space size={4}>
            <Button size="small" type="link" onClick={() => openForm(row)}>
              编辑
            </Button>
            <Button size="small" type="link" danger onClick={() => modal.confirm({ title: `删除仓库「${row.name}」？仍有库存的仓库不能删除。`, okButtonProps: { danger: true }, onOk: async () => { await api.delete(`/api/inventory/warehouses/${row.id}`); message.success('已删除'); list.refetch(); } })}>
              删除
            </Button>
          </Space>
        </PermissionGate>
      ),
    },
  ];

  return (
    <>
      <div className="table-toolbar">
        <span className="muted">共 {list.total} 个仓库</span>
        <PermissionGate perm="supply:warehouse:write">
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openForm()}>
            新建仓库
          </Button>
        </PermissionGate>
      </div>
      <DataTable<WarehouseRow> list={list} columns={columns} />
      <Modal open={open} onCancel={() => setOpen(false)} onOk={submit} confirmLoading={saving} okText="保存" cancelText="取消" title={editing?.id ? '编辑仓库' : '新建仓库'} destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="code" label="仓库编码" rules={[{ required: true }]} style={{ width: 160 }}>
              <Input />
            </Form.Item>
            <Form.Item name="name" label="仓库名称" rules={[{ required: true }]} style={{ width: 240 }}>
              <Input />
            </Form.Item>
            <Form.Item name="type" label="类型" rules={[{ required: true }]} style={{ width: 160 }}>
              <Select options={dictOptions(WAREHOUSE_TYPES)} />
            </Form.Item>
            <Form.Item name="currency" label="币种" style={{ width: 120 }}>
              <Select options={['CNY', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD'].map((c) => ({ value: c, label: c }))} />
            </Form.Item>
          </Space>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="provider" label="服务商 / 海外仓" style={{ width: 240 }}>
              <Input />
            </Form.Item>
            <Form.Item name="country" label="国家" style={{ width: 120 }}>
              <Input />
            </Form.Item>
            <Form.Item name="capacity" label="容量" style={{ width: 120 }}>
              <InputNumber style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item name="address" label="地址">
            <Input />
          </Form.Item>
          <Space style={{ display: 'flex' }} align="start" wrap>
            <Form.Item name="contact" label="联系人" style={{ width: 200 }}>
              <Input />
            </Form.Item>
            <Form.Item name="phone" label="电话" style={{ width: 200 }}>
              <Input />
            </Form.Item>
            <Form.Item name="is_default" label="默认仓" valuePropName="checked" style={{ width: 100 }}>
              <Switch />
            </Form.Item>
            <Form.Item name="status" label="状态" style={{ width: 120 }}>
              <Select options={[{ value: 'active', label: '启用' }, { value: 'inactive', label: '停用' }]} />
            </Form.Item>
          </Space>
          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function LocationsTab() {
  const list = useListQuery<LocationRow>('/api/inventory/locations', { defaultSort: 'warehouse_id' });
  const { message } = App.useApp();
  const warehouses = useOptions<{ id: number; name: string }>('/api/inventory/warehouses/options');
  const [genOpen, setGenOpen] = useState(false);
  const [form] = Form.useForm<{ warehouse_id: number; zones: string[]; aisles: number; levels: number; capacity: number }>();
  const generate = async () => {
    const values = await form.validateFields();
    const res = await api.post<{ created: number }>('/api/inventory/locations/generate', { ...values, zones: values.zones.map((z) => z.trim()).filter(Boolean) });
    message.success(`已生成 ${res.created} 个库位`);
    setGenOpen(false);
    list.refetch();
  };
  return (
    <>
      <div className="table-toolbar">
        <span className="muted">库位用于收货上架与拣货路径；可按区 / 巷道 / 层批量生成</span>
        <PermissionGate perm="supply:location:write">
          <Button size="small" type="primary" onClick={() => { form.resetFields(); setGenOpen(true); }}>
            批量生成库位
          </Button>
        </PermissionGate>
      </div>
      <DataTable<LocationRow>
        list={list}
        columns={[
          { title: '仓库', dataIndex: 'warehouse_name', width: 200 },
          { title: '库位编码', dataIndex: 'code', width: 140, render: (v: string) => <span className="mono">{v}</span> },
          { title: '库区', dataIndex: 'zone', width: 120, render: (v: string | null) => v ?? '-' },
          { title: '容量', dataIndex: 'capacity', width: 100, align: 'right' },
          { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => (v === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
        ]}
      />
      <Modal open={genOpen} onCancel={() => setGenOpen(false)} onOk={generate} okText="生成" cancelText="取消" title="批量生成库位" destroyOnClose>
        <Form form={form} layout="vertical" initialValues={{ aisles: 2, levels: 3, capacity: 200, zones: ['A', 'B'] }} style={{ marginTop: 8 }}>
          <Form.Item name="warehouse_id" label="仓库" rules={[{ required: true }]}>
            <Select options={warehouses.options} loading={warehouses.isLoading} />
          </Form.Item>
          <Form.Item name="zones" label="库区（每行一个）" rules={[{ required: true }]}>
            <Select mode="tags" tokenSeparators={[',', ' ']} />
          </Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="aisles" label="巷道数" rules={[{ required: true }]} style={{ width: 140 }}>
              <InputNumber min={1} max={20} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="levels" label="层数" rules={[{ required: true }]} style={{ width: 140 }}>
              <InputNumber min={1} max={10} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="capacity" label="每库位容量" style={{ width: 160 }}>
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <span className="muted">编码规则：区-巷道-层，例如 A-01-01</span>
        </Form>
      </Modal>
    </>
  );
}
