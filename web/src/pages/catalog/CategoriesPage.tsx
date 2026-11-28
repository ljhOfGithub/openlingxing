import { useState } from 'react';
import { App, Button, Card, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import { PageContainer } from '../../components/PageContainer.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useGet } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';

interface CategoryRow {
  id: number;
  name: string;
  key: string | null;
  parent_id: number | null;
  parent_name: string | null;
  sort: number;
  commission_rate: number | null;
  status: string;
  notes: string | null;
  product_count: number;
  children: CategoryRow[];
}

interface BrandRow {
  id: number;
  name: string;
  name_en: string | null;
  logo: string | null;
  website: string | null;
  status: string;
  notes: string | null;
  product_count: number;
}

type CategoryForm = { id?: number } & Record<string, unknown>;
type BrandForm = { id?: number } & Record<string, unknown>;

export default function CategoriesPage() {
  return (
    <PageContainer title="分类与品牌" desc="产品分类树决定默认佣金率（用于利润核算与定价试算）；品牌用于 Listing 与开发归属">
      <Card size="small" styles={{ body: { padding: 0 } }}>
        <Tabs items={[{ key: 'categories', label: '产品分类', children: <CategoriesTab /> }, { key: 'brands', label: '品牌', children: <BrandsTab /> }]} />
      </Card>
    </PageContainer>
  );
}

function CategoriesTab() {
  const tree = useGet<CategoryRow[]>('/api/catalog/categories');
  const flat = useGet<CategoryRow[]>('/api/catalog/categories', { flat: '1' });
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState<CategoryForm | null>(null);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const openForm = (row?: object) => {
    setEditing((row as CategoryForm | undefined) ?? null);
    form.resetFields();
    form.setFieldsValue((row ?? {}) as Parameters<typeof form.setFieldsValue>[0]);
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing?.id) await api.put(`/api/catalog/categories/${editing.id}`, values);
      else await api.post('/api/catalog/categories', values);
      message.success('已保存');
      setOpen(false);
      tree.refetch();
      flat.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnType<CategoryRow>[] = [
    { title: '分类', dataIndex: 'name', render: (v: string, r: CategoryRow) => (<span><b>{v}</b>{r.key ? <Tag bordered={false} style={{ marginLeft: 8 }}>{r.key}</Tag> : null}</span>) },
    { title: '默认佣金率', dataIndex: 'commission_rate', width: 120, render: (v: number | null) => (v !== null ? `${(v * 100).toFixed(1)}%` : '-') },
    { title: '产品数', dataIndex: 'product_count', width: 90, align: 'right' },
    { title: '排序', dataIndex: 'sort', width: 70 },
    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => (v === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
    { title: '备注', dataIndex: 'notes', ellipsis: true },
    {
      title: '操作',
      key: 'actions',
      width: 180,
      render: (_: unknown, row) => (
        <PermissionGate perm="supply:category:write">
          <Space size={4}>
            <Button size="small" type="link" onClick={() => openForm(row)}>
              编辑
            </Button>
            <Button size="small" type="link" onClick={() => openForm({ parent_id: row.id })}>
              添加子类
            </Button>
            <Button size="small" type="link" danger onClick={() => modal.confirm({ title: `删除分类「${row.name}」？`, okButtonProps: { danger: true }, onOk: async () => { await api.delete(`/api/catalog/categories/${row.id}`); message.success('已删除'); tree.refetch(); } })}>
              删除
            </Button>
          </Space>
        </PermissionGate>
      ),
    },
  ];

  return (
    <>
      <div className="table-toolbar" style={{ padding: '12px 16px 0' }}>
        <span className="muted">佣金率用于利润报表（平台佣金）与定价利润试算，可被 SKU 维度覆盖</span>
        <PermissionGate perm="supply:category:write">
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openForm()}>
            新建一级分类
          </Button>
        </PermissionGate>
      </div>
      <Table<CategoryRow> rowKey="id" size="small" dataSource={tree.data ?? []} loading={tree.isLoading} columns={columns} pagination={false} defaultExpandAllRows />
      <Modal open={open} onCancel={() => setOpen(false)} onOk={submit} confirmLoading={saving} okText="保存" cancelText="取消" title={editing?.id ? '编辑分类' : '新建分类'} destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Form.Item name="name" label="分类名称" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="key" label="分类标识" style={{ width: 200 }} help="如 home / electronics，用于匹配佣金率">
              <Input />
            </Form.Item>
            <Form.Item name="parent_id" label="上级分类" style={{ width: 220 }}>
              <Select allowClear options={flat.data?.map((c) => ({ value: c.id, label: c.name }))} />
            </Form.Item>
          </Space>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="commission_rate" label="默认佣金率" style={{ width: 200 }} help="0.15 = 15%">
              <InputNumber min={0} max={0.9} step={0.01} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="sort" label="排序" style={{ width: 120 }}>
              <InputNumber style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="status" label="状态" style={{ width: 140 }}>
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

function BrandsTab() {
  const brands = useGet<BrandRow[]>('/api/catalog/brands');
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState<BrandForm | null>(null);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const openForm = (row?: object) => {
    setEditing((row as BrandForm | undefined) ?? null);
    form.resetFields();
    form.setFieldsValue((row ?? {}) as Parameters<typeof form.setFieldsValue>[0]);
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing?.id) await api.put(`/api/catalog/brands/${editing.id}`, values);
      else await api.post('/api/catalog/brands', values);
      message.success('已保存');
      setOpen(false);
      brands.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnType<BrandRow>[] = [
    { title: '品牌', dataIndex: 'name', render: (v: string, r: BrandRow) => (<span>{r.logo ? <img src={r.logo} alt="" width={28} height={28} style={{ borderRadius: 6, marginRight: 8 }} /> : null}<b>{v}</b> <span className="muted">{r.name_en}</span></span>) },
    { title: '官网', dataIndex: 'website', ellipsis: true, render: (v: string | null) => (v ? <a href={v} target="_blank" rel="noreferrer">{v}</a> : '-') },
    { title: '产品数', dataIndex: 'product_count', width: 90, align: 'right' },
    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => (v === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
    {
      title: '操作',
      key: 'actions',
      width: 140,
      render: (_: unknown, row) => (
        <PermissionGate perm="supply:category:write">
          <Space size={4}>
            <Button size="small" type="link" onClick={() => openForm(row)}>
              编辑
            </Button>
            <Button size="small" type="link" danger onClick={() => modal.confirm({ title: `删除品牌「${row.name}」？`, okButtonProps: { danger: true }, onOk: async () => { await api.delete(`/api/catalog/brands/${row.id}`); message.success('已删除'); brands.refetch(); } })}>
              删除
            </Button>
          </Space>
        </PermissionGate>
      ),
    },
  ];

  return (
    <>
      <div className="table-toolbar" style={{ padding: '12px 16px 0' }}>
        <span />
        <PermissionGate perm="supply:category:write">
          <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openForm()}>
            新建品牌
          </Button>
        </PermissionGate>
      </div>
      <Table<BrandRow> rowKey="id" size="small" dataSource={brands.data ?? []} loading={brands.isLoading} columns={columns} pagination={false} />
      <Modal open={open} onCancel={() => setOpen(false)} onOk={submit} confirmLoading={saving} okText="保存" cancelText="取消" title={editing?.id ? '编辑品牌' : '新建品牌'} destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="name" label="品牌名" rules={[{ required: true }]} style={{ width: 220 }}>
              <Input />
            </Form.Item>
            <Form.Item name="name_en" label="英文名" style={{ width: 220 }}>
              <Input />
            </Form.Item>
          </Space>
          <Form.Item name="logo" label="Logo URL">
            <Input />
          </Form.Item>
          <Form.Item name="website" label="官网">
            <Input />
          </Form.Item>
          <Form.Item name="status" label="状态" style={{ width: 160 }}>
            <Select options={[{ value: 'active', label: '启用' }, { value: 'inactive', label: '停用' }]} />
          </Form.Item>
          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
