import { useState } from 'react';
import { App, Form, Input, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import { DateTime } from '../../components/format.tsx';
import { api } from '../../api/client.ts';

interface UserRow {
  id: number;
  username: string;
  name: string;
  email: string;
  phone: string;
  title: string;
  dept_id: number | null;
  dept_name: string | null;
  role_id: number;
  role_code: string;
  role_name: string;
  status: 'active' | 'disabled';
  last_login_at: string | null;
  created_at: string;
}

const searchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: '用户名 / 姓名 / 邮箱' },
  { name: 'dept_id', label: '部门', type: 'remoteSelect', remote: { endpoint: '/api/system/departments/options' } },
  { name: 'role_id', label: '角色', type: 'remoteSelect', remote: { endpoint: '/api/system/roles', valueKey: 'id', labelKey: 'name' } },
  { name: 'status', label: '状态', type: 'select', options: [{ value: 'active', label: '启用' }, { value: 'disabled', label: '停用' }] },
];

const formFields: FieldDef[] = [
  { name: 'username', label: '用户名', type: 'text', required: true, mode: 'create', help: '2-40 位字母数字 _ . @ -' },
  { name: 'password', label: '初始密码', type: 'text', required: true, mode: 'create', help: '至少 6 位，用户可在个人中心修改' },
  { name: 'name', label: '姓名', type: 'text', required: true },
  { name: 'role_id', label: '角色', type: 'remoteSelect', remote: { endpoint: '/api/system/roles', valueKey: 'id', labelKey: 'name' }, required: true },
  { name: 'dept_id', label: '部门', type: 'remoteSelect', remote: { endpoint: '/api/system/departments/options' } },
  { name: 'title', label: '职位', type: 'text' },
  { name: 'email', label: '邮箱', type: 'text' },
  { name: 'phone', label: '手机', type: 'text' },
  { name: 'status', label: '状态', type: 'select', options: [{ value: 'active', label: '启用' }, { value: 'disabled', label: '停用' }], span: 24 },
];

const columns: ColumnType<UserRow>[] = [
  { title: 'ID', dataIndex: 'id', width: 60 },
  { title: '姓名', dataIndex: 'name', width: 150, render: (v: string, r) => (<span><b>{v}</b> <span className="muted">@{r.username}</span></span>) },
  { title: '部门 / 职位', key: 'dept', width: 180, render: (_: unknown, r) => (r.dept_name ? `${r.dept_name} · ${r.title ?? '-'}` : '-') },
  { title: '角色', dataIndex: 'role_name', width: 120, render: (v: string, r) => <Tag color={r.role_code === 'admin' ? 'geekblue' : 'blue'}>{v}</Tag> },
  { title: '邮箱', dataIndex: 'email', width: 200, ellipsis: true },
  { title: '手机', dataIndex: 'phone', width: 130, render: (v: string) => v || '-' },
  { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => (v === 'active' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
  { title: '最近登录', dataIndex: 'last_login_at', width: 150, render: (v: string) => <DateTime value={v} /> },
];

export default function UsersPage() {
  const { modal, message } = App.useApp();
  const [form] = Form.useForm<{ password: string }>();

  const resetPassword = (row: UserRow) => {
    form.resetFields();
    modal.confirm({
      title: `重置 ${row.name} 的密码`,
      icon: null,
      content: (
        <Form form={form} layout="vertical" style={{ marginTop: 12 }}>
          <Form.Item name="password" label="新密码" rules={[{ required: true, min: 6, message: '至少 6 位' }]}>
            <Input.Password placeholder="至少 6 位" autoFocus />
          </Form.Item>
        </Form>
      ),
      okText: '重置',
      cancelText: '取消',
      onOk: async () => {
        const { password } = await form.validateFields();
        await api.post(`/api/system/users/${row.id}/reset-password`, { password });
        message.success('密码已重置');
      },
    });
  };

  return (
    <ResourcePage<UserRow>
      title="用户管理"
      desc="员工账号、角色与部门归属；停用后立即失效所有登录会话"
      endpoint="/api/system/users"
      perm="system:user:read"
      writePerm="system:user:write"
      columns={columns}
      searchFields={searchFields}
      formFields={formFields}
      defaultSort="id"
      exportName="users"
      hideDefaultActions
      actionsColumnWidth={220}
      rowActions={(row, ctx) => [
        { label: '编辑', perm: 'system:user:write', onClick: () => ctx.openEdit(row) },
        {
          label: row.status === 'active' ? '停用' : '启用',
          perm: 'system:user:write',
          hidden: row.role_code === 'admin',
          danger: row.status === 'active',
          confirm: row.status === 'active' ? `停用 ${row.name} 后其所有会话将失效，确认？` : false,
          onClick: async () => {
            await api.put(`/api/system/users/${row.id}`, { status: row.status === 'active' ? 'disabled' : 'active' });
            ctx.refetch();
          },
        },
        { label: '重置密码', perm: 'system:user:write', onClick: () => resetPassword(row) },
        { label: '删除', danger: true, perm: 'system:user:write', hidden: row.role_code === 'admin', confirm: `删除用户 ${row.name}？`, onClick: () => ctx.remove(row) },
      ]}
    />
  );
}
