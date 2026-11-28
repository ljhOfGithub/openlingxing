import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { DateTime } from '../../components/format.tsx';
import { DetailDrawer, JsonView } from '../../components/DetailDrawer.tsx';

interface LogRow {
  id: number;
  user_id: number;
  username: string;
  module: string;
  action: string;
  method: string;
  path: string;
  target_type: string;
  target_id: string;
  detail: unknown;
  ip: string;
  status: number;
  duration_ms: number;
  created_at: string;
}

const actionColor: Record<string, string> = { create: 'green', update: 'blue', delete: 'red', get: 'default' };

const columns: ColumnType<LogRow>[] = [
  { title: '时间', dataIndex: 'created_at', width: 150, render: (v: string) => <DateTime value={v} /> },
  { title: '用户', dataIndex: 'username', width: 120 },
  { title: '模块', dataIndex: 'module', width: 100, render: (v: string) => <Tag bordered={false}>{v}</Tag> },
  { title: '动作', dataIndex: 'action', width: 80, render: (v: string) => <Tag color={actionColor[v] ?? 'default'}>{v}</Tag> },
  { title: '请求', key: 'req', render: (_: unknown, r) => (<span className="mono">{r.method} {r.path}</span>) },
  { title: '对象', key: 'target', width: 160, render: (_: unknown, r) => (r.target_type ? <span className="mono">{r.target_type}#{r.target_id}</span> : '-') },
  { title: '状态', dataIndex: 'status', width: 70, render: (v: number) => <Tag color={v < 400 ? 'green' : 'red'}>{v}</Tag> },
  { title: '耗时', dataIndex: 'duration_ms', width: 80, render: (v: number) => `${v}ms` },
  { title: 'IP', dataIndex: 'ip', width: 120 },
];

export default function AuditLogsPage() {
  return (
    <ResourcePage<LogRow>
      title="操作日志"
      desc="所有写操作与关键读取的审计记录（敏感字段已脱敏）"
      endpoint="/api/audit-logs"
      perm="system:audit_log:read"
      columns={columns}
      defaultSort="-created_at"
      defaultPageSize={50}
      disableCreate
      disableDelete
      disableEdit
      searchFields={[
        { name: 'keyword', label: '关键词', type: 'text', placeholder: '路径 / 用户 / 对象ID' },
        { name: 'module', label: '模块', type: 'text', placeholder: '如 system / sales' },
        { name: 'action', label: '动作', type: 'select', options: ['create', 'update', 'delete'].map((v) => ({ value: v, label: v })) },
        { name: 'date', label: '时间', type: 'dateRange', rangeKeys: ['from', 'to'] },
      ]}
      detail={(row) => (
        <div>
          <JsonView value={row.detail} />
        </div>
      )}
      detailTitle={() => '请求详情'}
    />
  );
}
