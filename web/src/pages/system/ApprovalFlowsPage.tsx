import { useState } from 'react';
import { App, Button, Card, Form, Input, Select, Space, Table, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { PageContainer } from '../../components/PageContainer.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useGet, useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';

interface FlowRow {
  id: number;
  doc_type: string;
  doc_type_label: string;
  name: string;
  description: string | null;
  dept_id: number | null;
  dept_name: string | null;
  levels: Array<{ name?: string; approvers: Array<{ type: 'role' | 'user' | 'dept_manager'; id?: number }> }>;
  enabled: boolean;
}

interface LevelForm {
  name?: string;
  approvers: Array<{ type: 'role' | 'user' | 'dept_manager'; id?: number }>;
}

export default function ApprovalFlowsPage() {
  const flows = useGet<FlowRow[]>('/api/system/approvals/flows');
  const docTypes = useGet<Array<{ type: string; label: string }>>('/api/system/approvals/doc-types');
  const depts = useOptions<{ id: number; name: string }>('/api/system/departments/options');
  const users = useOptions<{ id: number; name: string; username: string }>('/api/system/users/options', { labelKey: ['name', 'username'] });
  const roles = useOptions<{ id: number; name: string }>('/api/system/roles', { valueKey: 'id', labelKey: 'name' });
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState<Partial<FlowRow> | null>(null);
  const [form] = Form.useForm<{ name: string; doc_type: string; description?: string; dept_id?: number | null; enabled: boolean; levels: LevelForm[] }>();
  const [saving, setSaving] = useState(false);

  const openEdit = (flow?: FlowRow) => {
    setEditing(flow ? { ...flow } : { levels: [{ name: '第一级', approvers: [{ type: 'role' }] }] });
    form.resetFields();
    form.setFieldsValue(flow ? { name: flow.name, doc_type: flow.doc_type, description: flow.description ?? undefined, dept_id: flow.dept_id, enabled: flow.enabled, levels: flow.levels } : { name: '', doc_type: '', enabled: true, levels: [{ name: '第一级', approvers: [{ type: 'role' }] }] });
  };

  const save = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const body = { ...values, dept_id: values.dept_id ?? null };
      if (editing?.id) await api.put(`/api/system/approvals/flows/${editing.id}`, body);
      else await api.post('/api/system/approvals/flows', body);
      message.success('审批流已保存');
      setEditing(null);
      flows.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnType<FlowRow>[] = [
    { title: '单据类型', dataIndex: 'doc_type_label', width: 160, render: (v: string) => <Tag color="blue">{v}</Tag> },
    { title: '流程名称', dataIndex: 'name', width: 200 },
    { title: '适用部门', dataIndex: 'dept_name', width: 140, render: (v: string | null) => v ?? '全部部门' },
    { title: '审批层级', key: 'levels', render: (_: unknown, r: FlowRow) => r.levels.map((l, i) => <Tag key={i} style={{ marginBottom: 2 }}>{l.name ?? `第 ${i + 1} 级`}：{l.approvers.map((a) => (a.type === 'dept_manager' ? '部门负责人' : a.type === 'role' ? `角色#${a.id}` : `用户#${a.id}`)).join(' / ')}</Tag>) },
    { title: '状态', dataIndex: 'enabled', width: 80, render: (v: boolean) => (v ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
    {
      title: '操作',
      key: 'actions',
      width: 140,
      render: (_: unknown, row) => (
        <PermissionGate perm="system:approval_flow:write">
          <Space size={4}>
            <Button size="small" type="link" onClick={() => openEdit(row)}>
              编辑
            </Button>
            <Button size="small" type="link" danger onClick={() => modal.confirm({ title: `删除审批流「${row.name}」？`, okButtonProps: { danger: true }, onOk: async () => { await api.delete(`/api/system/approvals/flows/${row.id}`); message.success('已删除'); flows.refetch(); } })}>
              删除
            </Button>
          </Space>
        </PermissionGate>
      ),
    },
  ];

  return (
    <PageContainer title="审批流设置" desc="按单据类型配置多级审批；部门负责人由组织架构中的负责人自动解析" extra={<PermissionGate perm="system:approval_flow:write"><Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit()}>新建审批流</Button></PermissionGate>}>
      <Table<FlowRow> rowKey="id" size="small" dataSource={flows.data ?? []} loading={flows.isLoading} columns={columns} pagination={false} />
      {editing && (
        <Card size="small" title={editing.id ? `编辑：${editing.name}` : '新建审批流'} style={{ marginTop: 16 }}>
          <Form form={form} layout="vertical">
            <Space style={{ display: 'flex' }} align="start">
              <Form.Item name="doc_type" label="单据类型" rules={[{ required: true }]} style={{ width: 200 }}>
                <Select options={docTypes.data?.map((d) => ({ value: d.type, label: d.label }))} disabled={!!editing.id} placeholder="选择单据类型" />
              </Form.Item>
              <Form.Item name="name" label="流程名称" rules={[{ required: true }]} style={{ width: 220 }}>
                <Input />
              </Form.Item>
              <Form.Item name="dept_id" label="适用部门" style={{ width: 220 }} help="留空则对所有部门生效">
                <Select allowClear options={depts.options} loading={depts.isLoading} />
              </Form.Item>
              <Form.Item name="enabled" label="启用" valuePropName="checked" style={{ width: 80 }}>
                <Select options={[{ value: true, label: '启用' }, { value: false, label: '停用' }]} />
              </Form.Item>
            </Space>
            <Form.Item name="description" label="说明">
              <Input />
            </Form.Item>
            <Form.List name="levels">
              {(fields, { add, remove }) => (
                <>
                  {fields.map((f) => (
                    <Card key={f.key} size="small" type="inner" title={`第 ${f.name + 1} 级`} extra={fields.length > 1 ? <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => remove(f.name)} /> : null} style={{ marginBottom: 8 }}>
                      <Space style={{ display: 'flex' }} align="start">
                        <Form.Item name={[f.name, 'name']} label="层级名称" style={{ width: 160 }}>
                          <Input placeholder="如 采购主管" />
                        </Form.Item>
                        <Form.Item name={[f.name, 'approvers', 0, 'type']} label="审批人类型" rules={[{ required: true }]} style={{ width: 160 }}>
                          <Select options={[{ value: 'dept_manager', label: '发起人部门负责人' }, { value: 'role', label: '指定角色' }, { value: 'user', label: '指定用户' }]} />
                        </Form.Item>
                        <Form.Item noStyle shouldUpdate={(prev, cur) => JSON.stringify(prev.levels?.[f.name]?.approvers?.[0]?.type) !== JSON.stringify(cur.levels?.[f.name]?.approvers?.[0]?.type)}>
                          {({ getFieldValue }) => {
                            const type = getFieldValue(['levels', f.name, 'approvers', 0, 'type']);
                            if (type === 'role') return (<Form.Item name={[f.name, 'approvers', 0, 'id']} label="角色" rules={[{ required: true }]} style={{ width: 220 }}><Select options={roles.options} loading={roles.isLoading} /></Form.Item>);
                            if (type === 'user') return (<Form.Item name={[f.name, 'approvers', 0, 'id']} label="用户" rules={[{ required: true }]} style={{ width: 220 }}><Select showSearch optionFilterProp="label" options={users.options} loading={users.isLoading} /></Form.Item>);
                            if (type === 'dept_manager') return (<Form.Item name={[f.name, 'approvers', 0, 'id']} label="指定部门（留空=发起人部门）" style={{ width: 260 }}><Select allowClear options={depts.options} loading={depts.isLoading} /></Form.Item>);
                            return null;
                          }}
                        </Form.Item>
                      </Space>
                    </Card>
                  ))}
                  <Button type="dashed" block icon={<PlusOutlined />} onClick={() => add({ name: `第 ${fields.length + 1} 级`, approvers: [{ type: 'role' }] })}>
                    添加审批层级
                  </Button>
                </>
              )}
            </Form.List>
            <Space style={{ marginTop: 16 }}>
              <Button type="primary" loading={saving} onClick={save}>
                保存
              </Button>
              <Button onClick={() => setEditing(null)}>取消</Button>
            </Space>
          </Form>
        </Card>
      )}
    </PageContainer>
  );
}
