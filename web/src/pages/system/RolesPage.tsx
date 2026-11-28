import { useMemo, useState } from 'react';
import { App, Button, Card, Checkbox, Drawer, Empty, Form, Input, Modal, Select, Space, Table, Tag, Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { PageContainer } from '../../components/PageContainer.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useGet } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { PERMISSIONS } from '@shared/permissions';
import { DescriptionList } from '../../components/DetailDrawer.tsx';

interface RoleRow {
  id: number;
  code: string;
  name: string;
  description: string;
  permissions: string[];
  data_scope: { stores: 'all' | number[]; products?: 'all' | number[] };
  is_system: boolean;
  users_count: number;
  sort: number;
}

function permTreeData(): DataNode[] {
  return PERMISSIONS.map((m) => ({
    key: `m:${m.module}`,
    title: m.label,
    children: m.resources.map((r) => ({
      key: `r:${m.module}:${r.resource}`,
      title: r.label,
      children: r.actions.map((a) => ({ key: `${m.module}:${r.resource}:${a}`, title: ({ read: '查看', write: '编辑', delete: '删除', approve: '审批', export: '导出' } as Record<string, string>)[a] ?? a, isLeaf: true })),
    })),
  }));
}

const TREE = permTreeData();
const ALL_CODES = PERMISSIONS.flatMap((m) => m.resources.flatMap((r) => r.actions.map((a) => `${m.module}:${r.resource}:${a}`)));

export default function RolesPage() {
  const roles = useGet<RoleRow[]>('/api/system/roles');
  const stores = useGet<Array<{ id: number; name: string }>>('/api/system/stores/options');
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState<Partial<RoleRow> | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [selected, setSelected] = useState<RoleRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<Partial<RoleRow>>();

  const openEdit = (role?: RoleRow) => {
    setEditing(role ? { ...role } : { code: '', name: '', description: '', permissions: [], data_scope: { stores: 'all' } });
    setChecked(role?.permissions.includes('*') ? ALL_CODES : role?.permissions ?? []);
    form.setFieldsValue(role ? { ...role } : { code: '', name: '', description: '', permissions: [], data_scope: { stores: 'all' } });
    setSelected(role ?? null);
  };

  const save = async () => {
    if (!editing) return;
    const values = await form.validateFields();
    const isWildcard = checked.length === ALL_CODES.length;
    setSaving(true);
    try {
      const body = { ...values, permissions: isWildcard ? ['*'] : checked };
      if (editing.id) await api.put(`/api/system/roles/${editing.id}`, body);
      else await api.post('/api/system/roles', body);
      message.success('角色已保存');
      setEditing(null);
      roles.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const treeChecked = useMemo(() => {
    // antd Tree wants leaf keys + handles parents automatically with checkStrictly=false
    return checked.filter((k) => !k.startsWith('m:') && !k.startsWith('r:'));
  }, [checked]);

  return (
    <PageContainer
      title="角色权限"
      desc="功能权限（菜单 / 操作）+ 数据权限（可见店铺）。超级管理员拥有全部权限。"
      extra={
        <PermissionGate perm="system:role:write">
          <Button type="primary" onClick={() => openEdit()}>
            新建角色
          </Button>
        </PermissionGate>
      }
    >
      <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 16 }}>
        <Card size="small" title="角色列表" styles={{ body: { padding: 0 } }}>
          <Table<RoleRow>
            rowKey="id"
            size="small"
            dataSource={roles.data ?? []}
            pagination={false}
            loading={roles.isLoading}
            rowClassName={(r) => (selected?.id === r.id ? 'ant-table-row-selected' : '')}
            onRow={(r) => ({ onClick: () => { setSelected(r); setChecked(r.permissions.includes('*') ? ALL_CODES : r.permissions); } })}
            columns={[
              { title: '角色', dataIndex: 'name', render: (v: string, r) => (<div><b>{v}</b> {r.is_system ? <Tag style={{ marginLeft: 4 }}>预置</Tag> : null}<div className="muted">{r.description}</div></div>) },
              { title: '用户数', dataIndex: 'users_count', width: 70, align: 'right' },
            ]}
          />
        </Card>
        <Card
          size="small"
          title={editing ? (editing.id ? `编辑角色：${editing.name}` : '新建角色') : selected ? `权限明细：${selected.name}` : '选择一个角色查看 / 编辑权限'}
          extra={
            selected && !editing ? (
              <Space>
                <PermissionGate perm="system:role:write">
                  <Button size="small" onClick={() => openEdit(selected)}>
                    编辑
                  </Button>
                </PermissionGate>
                <PermissionGate perm="system:role:write">
                  <Button size="small" danger disabled={selected.is_system} onClick={() => modal.confirm({ title: `删除角色 ${selected.name}？`, okButtonProps: { danger: true }, onOk: async () => { await api.delete(`/api/system/roles/${selected.id}`); message.success('已删除'); setSelected(null); roles.refetch(); } })}>
                    删除
                  </Button>
                </PermissionGate>
              </Space>
            ) : null
          }
        >
          {editing ? (
            <Form form={form} layout="vertical" size="small">
              <Space style={{ display: 'flex' }} align="start">
                <Form.Item name="code" label="角色编码" rules={[{ required: true, pattern: /^[a-z][a-z0-9_]{1,30}$/, message: '小写字母数字下划线' }]} style={{ width: 180 }}>
                  <Input disabled={!!editing.is_system} />
                </Form.Item>
                <Form.Item name="name" label="角色名称" rules={[{ required: true }]} style={{ width: 200 }}>
                  <Input />
                </Form.Item>
                <Form.Item name="sort" label="排序" style={{ width: 80 }}>
                  <Input type="number" />
                </Form.Item>
              </Space>
              <Form.Item name="description" label="描述">
                <Input />
              </Form.Item>
              <Form.Item label="功能权限" required>
                <div style={{ border: '1px solid #eef1f6', borderRadius: 6, padding: 8, maxHeight: 360, overflow: 'auto' }}>
                  <Tree checkable defaultExpandAll checkStrictly={false} treeData={TREE} checkedKeys={treeChecked} onCheck={(keys) => setChecked((Array.isArray(keys) ? keys : keys.checked) as string[])} />
                </div>
                <Space style={{ marginTop: 6 }}>
                  <Button size="small" onClick={() => setChecked(ALL_CODES)}>全选</Button>
                  <Button size="small" onClick={() => setChecked(ALL_CODES.filter((c) => c.endsWith(':read')))}>仅查看</Button>
                  <Button size="small" onClick={() => setChecked([])}>清空</Button>
                  <span className="muted">已选 {checked.length} / {ALL_CODES.length} 项{checked.length === ALL_CODES.length ? '（将保存为通配符 *）' : ''}</span>
                </Space>
              </Form.Item>
              <Form.Item label="数据权限 – 可见店铺" name={['data_scope', 'stores']} rules={[{ required: true }]} help="限制该角色只能看到所选店铺的数据（列表、报表、导出均生效）">
                <Select options={[{ value: 'all', label: '全部店铺' }, ...(stores.data ?? []).map((s) => ({ value: s.id, label: s.name }))]} style={{ width: 320 }} />
              </Form.Item>
              <Space>
                <Button type="primary" loading={saving} onClick={save}>保存</Button>
                <Button onClick={() => setEditing(null)}>取消</Button>
              </Space>
            </Form>
          ) : selected ? (
            <>
              <DescriptionList column={3} items={[{ label: '角色编码', value: <span className="mono">{selected.code}</span> }, { label: '用户数', value: selected.users_count }, { label: '数据范围', value: selected.data_scope?.stores === 'all' ? '全部店铺' : `限定 ${selected.data_scope?.stores?.length ?? 0} 个店铺` }]} />
              <div style={{ marginTop: 12, maxHeight: 420, overflow: 'auto' }}>
                <Tree checkable disabled defaultExpandAll treeData={TREE} checkedKeys={selected.permissions.includes('*') ? ALL_CODES : selected.permissions} />
              </div>
            </>
          ) : (
            <Empty description="从左侧选择角色" />
          )}
        </Card>
      </div>
    </PageContainer>
  );
}
