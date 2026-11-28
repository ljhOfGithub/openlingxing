import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { PageContainer } from '../../components/PageContainer.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useGet, useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';

interface DeptRow {
  id: number;
  name: string;
  code: string | null;
  parent_id: number | null;
  manager_id: number | null;
  manager_name: string | null;
  sort: number;
  status: string;
  notes: string | null;
  headcount: number;
  children: DeptRow[];
}

type DeptForm = { id?: number } & Record<string, unknown>;

export default function DepartmentsPage() {
  const tree = useGet<DeptRow[]>('/api/system/departments');
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState<DeptForm | null>(null);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<DeptForm>();
  const [saving, setSaving] = useState(false);
  const parentOptions = useOptions<{ id: number; name: string }>('/api/system/departments/options');
  const userOptions = useOptions<{ id: number; name: string; username: string }>('/api/system/users/options', { labelKey: ['name', 'username'] });

  const openForm = (dept?: object) => {
    setEditing((dept as DeptForm | undefined) ?? null);
    form.resetFields();
    form.setFieldsValue((dept ?? {}) as Parameters<typeof form.setFieldsValue>[0]);
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing?.id) await api.put(`/api/system/departments/${editing.id}`, values);
      else await api.post('/api/system/departments', values);
      message.success('已保存');
      setOpen(false);
      tree.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const remove = (row: DeptRow) =>
    modal.confirm({
      title: `删除部门「${row.name}」？`,
      okButtonProps: { danger: true },
      onOk: async () => {
        await api.delete(`/api/system/departments/${row.id}`);
        message.success('已删除');
        tree.refetch();
      },
    });

  const columns: ColumnType<DeptRow>[] = [
    { title: '部门', dataIndex: 'name', render: (v: string, r) => (<span><b>{v}</b>{r.code ? <span className="muted" style={{ marginLeft: 6 }}>{r.code}</span> : null}</span>) },
    { title: '负责人', dataIndex: 'manager_name', width: 140, render: (v: string | null) => v ?? '-' },
    { title: '人数', dataIndex: 'headcount', width: 80, align: 'right' },
    { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => (v === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
    { title: '备注', dataIndex: 'notes', ellipsis: true },
    {
      title: '操作',
      key: 'actions',
      width: 200,
      render: (_: unknown, row) => (
        <PermissionGate perm="system:department:write">
          <Space size={4}>
            <Button size="small" type="link" onClick={() => openForm(row)}>
              编辑
            </Button>
            <Button size="small" type="link" onClick={() => openForm({ parent_id: row.id })}>
              添加子部门
            </Button>
            <Button size="small" type="link" danger onClick={() => remove(row)}>
              删除
            </Button>
          </Space>
        </PermissionGate>
      ),
    },
  ];

  return (
    <PageContainer
      title="组织架构"
      desc="部门层级决定审批人（部门负责人）与数据共享范围"
      extra={
        <PermissionGate perm="system:department:write">
          <Button type="primary" onClick={() => openForm()}>
            新建部门
          </Button>
        </PermissionGate>
      }
    >
      <Table<DeptRow> rowKey="id" size="small" pagination={false} loading={tree.isLoading} dataSource={tree.data ?? []} columns={columns} defaultExpandAllRows />
      <Modal open={open} onCancel={() => setOpen(false)} onOk={submit} confirmLoading={saving} okText="保存" cancelText="取消" title={editing?.id ? '编辑部门' : '新建部门'} destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Form.Item name="name" label="部门名称" rules={[{ required: true, message: '请输入部门名称' }]}>
            <Input />
          </Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="code" label="部门编码" style={{ width: 180 }}>
              <Input />
            </Form.Item>
            <Form.Item name="parent_id" label="上级部门" style={{ width: 240 }}>
              <Select allowClear showSearch optionFilterProp="label" loading={parentOptions.isLoading} options={parentOptions.options.filter((o) => o.value !== editing?.id)} />
            </Form.Item>
          </Space>
          <Form.Item name="manager_id" label="负责人">
            <Select allowClear showSearch optionFilterProp="label" loading={userOptions.isLoading} options={userOptions.options} />
          </Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="sort" label="排序" style={{ width: 120 }}>
              <InputNumber style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="status" label="状态" style={{ width: 160 }}>
              <Select options={[{ value: 'active', label: '启用' }, { value: 'inactive', label: '停用' }]} />
            </Form.Item>
          </Space>
          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
}
