import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Badge, Button, Card, Space, Table, Tabs, Tag, Timeline, Typography } from 'antd';
import type { BadgeProps } from 'antd';
import { CheckOutlined, CloseOutlined, UndoOutlined } from '@ant-design/icons';
import { PageContainer } from '../../components/PageContainer.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { DateTime } from '../../components/format.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useGet, useListQuery } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { StatCard } from '../../components/StatCard.tsx';

interface Instance {
  id: number;
  task_id?: number;
  doc_type: string;
  doc_type_label: string;
  doc_table: string | null;
  doc_id: number | null;
  doc_no: string | null;
  title: string;
  summary: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  current_level: number;
  initiator_name: string | null;
  dept_name: string | null;
  submitted_at: string | null;
  finished_at: string | null;
  created_at: string;
  pending_tasks: number;
  approved_tasks: number;
  current_approvers: string | null;
}

interface Task {
  id: number;
  level: number;
  approver_id: number;
  approver_name: string;
  status: string;
  comment: string | null;
  decided_at: string | null;
}

const statusColor: Record<string, BadgeProps['status']> = { pending: 'processing', approved: 'success', rejected: 'error', cancelled: 'default' };
const statusLabel: Record<string, string> = { pending: '审批中', approved: '已通过', rejected: '已驳回', cancelled: '已撤回' };

export default function ApprovalsPage() {
  const { message } = App.useApp();
  const [tab, setTab] = useState<'mine' | 'submitted' | 'all'>('mine');
  const pending = useGet<Instance[]>('/api/system/approvals/my/pending');
  const submitted = useGet<Instance[]>('/api/system/approvals/my/submitted');
  const summary = useGet<{ pendingMine: number; pendingAll: number; approved: number; rejected: number; avgHours: number }>('/api/system/approvals/summary');
  const all = useListQuery<Instance>('/api/system/approvals/instances', { defaultSort: '-created_at' });
  const [detail, setDetail] = useState<{ instance: Instance; tasks: Task[]; levels: Array<{ name?: string }> } | null>(null);

  const decide = async (instance: Instance, decision: 'approved' | 'rejected', comment?: string) => {
    if (!instance.task_id) return;
    const res = await api.post<{ status: string }>(`/api/system/approvals/tasks/${instance.task_id}/decide`, { decision, comment });
    message.success(decision === 'approved' ? '已同意' : '已驳回');
    pending.refetch();
    submitted.refetch();
    all.refetch();
    summary.refetch();
    setDetail(null);
    return res;
  }

  const cancel = async (instance: Instance) => {
    await api.post(`/api/system/approvals/instances/${instance.id}/cancel`);
    message.success('已撤回');
    submitted.refetch();
    all.refetch();
  };

  const openDetail = async (row: Instance) => {
    const res = await api.get<{ instance?: never } & Instance & { tasks: Task[]; levels: Array<{ name?: string }> }>(`/api/system/approvals/instances/${row.id}`);
    setDetail({ instance: { ...row, ...res, task_id: row.task_id }, tasks: res.tasks, levels: res.levels });
  };

  const columns = [
    { title: '单据', dataIndex: 'title', render: (v: string, r: Instance) => (<div><div>{v}</div><div className="muted" style={{ fontSize: 11 }}>{r.doc_type_label} · {r.doc_no ?? `#${r.doc_id}`}</div></div>) },
    { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <Badge status={statusColor[v]} text={statusLabel[v]} /> },
    { title: '发起人', dataIndex: 'initiator_name', width: 160, render: (v: string | null, r: Instance) => (<div>{v}<div className="muted" style={{ fontSize: 11 }}>{r.dept_name}</div></div>) },
    { title: '当前审批人', dataIndex: 'current_approvers', width: 140, render: (v: string | null, r: Instance) => (r.status === 'pending' ? <span><Tag color="blue">第 {r.current_level} 级</Tag>{v ?? '-'}</span> : '-') },
    { title: '进度', key: 'progress', width: 120, render: (_: unknown, r: Instance) => `${r.approved_tasks} 已同意 / ${r.pending_tasks} 待处理` },
    { title: '提交时间', dataIndex: 'submitted_at', width: 150, render: (v: string) => <DateTime value={v} /> },
    {
      title: '操作',
      key: 'actions',
      width: 200,
      render: (_: unknown, r: Instance) => (
        <Space size={4} wrap>
          <Button size="small" type="link" onClick={() => void openDetail(r)}>
            详情
          </Button>
          {tab === 'mine' && r.task_id && (
            <PermissionGate perm="home:approval:approve">
              <Button size="small" type="link" icon={<CheckOutlined />} style={{ color: '#16a34a' }} onClick={() => void decide(r, 'approved')}>
                同意
              </Button>
              <Button size="small" type="link" danger icon={<CloseOutlined />} onClick={() => void decide(r, 'rejected', '不符合要求')}>
                驳回
              </Button>
            </PermissionGate>
          )}
          {tab === 'submitted' && r.status === 'pending' && (
            <Button size="small" type="link" icon={<UndoOutlined />} onClick={() => void cancel(r)}>
              撤回
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <PageContainer title="审批工作台" desc="采购单、请款、调拨、库存调整等单据的集中审批与进度跟踪">
      <div className="stat-grid" style={{ marginBottom: 12 }}>
        <StatCard label="待我审批" value={summary.data?.pendingMine ?? 0} accent="#f97316" />
        <StatCard label="全部待审批" value={summary.data?.pendingAll ?? 0} accent="#2563eb" />
        <StatCard label="累计通过" value={summary.data?.approved ?? 0} accent="#16a34a" />
        <StatCard label="累计驳回" value={summary.data?.rejected ?? 0} accent="#dc2626" />
        <StatCard label="平均审批时长" value={`${summary.data?.avgHours ?? 0} 小时`} accent="#8b5cf6" tip="从提交到最终结论的平均耗时" />
      </div>
      <Card size="small" styles={{ body: { padding: 0 } }}>
        <Tabs
          activeKey={tab}
          onChange={(k) => setTab(k as typeof tab)}
          items={[
            { key: 'mine', label: <span>待我审批 <Badge count={pending.data?.length ?? 0} color="#f97316" /></span>, children: <Table<Instance> rowKey="id" size="small" dataSource={pending.data ?? []} loading={pending.isLoading} columns={columns} pagination={{ pageSize: 20, size: 'small' }} /> },
            { key: 'submitted', label: '我发起的', children: <Table<Instance> rowKey="id" size="small" dataSource={submitted.data ?? []} loading={submitted.isLoading} columns={columns} pagination={{ pageSize: 20, size: 'small' }} /> },
            {
              key: 'all',
              label: '全部单据',
              children: (
                <Space direction="vertical" style={{ width: '100%' }}>
                  <Space wrap>
                    {(['pending', 'approved', 'rejected', 'cancelled'] as const).map((s) => (
                      <Button key={s} size="small" type={all.filters.status === s ? 'primary' : 'default'} onClick={() => all.setFilters({ status: all.filters.status === s ? undefined : s })}>
                        {statusLabel[s]}
                      </Button>
                    ))}
                  </Space>
                  <Table<Instance> rowKey="id" size="small" dataSource={all.items} loading={all.isLoading} columns={columns} pagination={{ current: all.params.page, pageSize: all.params.pageSize, total: all.total, size: 'small', showTotal: (t) => `共 ${t} 条`, onChange: (p, ps) => all.setPage(p, ps) }} />
                </Space>
              ),
            },
          ]}
        />
      </Card>
      {detail && <ApprovalDetail detail={detail} onClose={() => setDetail(null)} onDecide={(d) => void decide(detail.instance, d)} canDecide={!!detail.instance.task_id} />}
    </PageContainer>
  );
}

function ApprovalDetail({ detail, onClose, onDecide, canDecide }: { detail: { instance: Instance; tasks: Task[]; levels: Array<{ name?: string }> }; onClose: () => void; onDecide: (d: 'approved' | 'rejected') => void; canDecide: boolean }) {
  const { instance, tasks, levels } = detail;
  return (
    <Card size="small" title={instance.title} extra={<Button type="link" onClick={onClose}>关闭</Button>} style={{ marginTop: 12 }}>
      <DescriptionList
        column={3}
        items={[
          { label: '单据类型', value: instance.doc_type_label },
          { label: '单据编号', value: instance.doc_no ?? instance.doc_id },
          { label: '状态', value: <Badge status={statusColor[instance.status]} text={statusLabel[instance.status]} /> },
          { label: '发起人', value: instance.initiator_name },
          { label: '部门', value: instance.dept_name },
          { label: '提交时间', value: <DateTime value={instance.submitted_at} /> },
          { label: '单据摘要', value: <pre className="mono" style={{ margin: 0 }}>{JSON.stringify(instance.summary, null, 2)}</pre>, span: 3 },
        ]}
      />
      <Typography.Title level={5} style={{ marginTop: 16 }}>
        审批流程
      </Typography.Title>
      <Timeline
        items={tasks.map((t) => ({
          color: t.status === 'approved' ? 'green' : t.status === 'rejected' ? 'red' : t.status === 'pending' ? 'blue' : 'gray',
          children: (
            <div>
              <div>
                <b>{levels[t.level - 1]?.name ?? `第 ${t.level} 级`}</b> · {t.approver_name} · {t.status === 'pending' ? '待处理' : t.status === 'approved' ? '已同意' : t.status === 'rejected' ? '已驳回' : '已取消'}
              </div>
              {t.comment && <div className="muted">{t.comment}</div>}
              {t.decided_at && <div className="muted" style={{ fontSize: 11 }}>{t.decided_at.replace('T', ' ').slice(0, 16)}</div>}
            </div>
          ),
        }))}
      />
      {canDecide && instance.status === 'pending' && (
        <Space>
          <Button type="primary" icon={<CheckOutlined />} onClick={() => onDecide('approved')}>
            同意
          </Button>
          <Button danger icon={<CloseOutlined />} onClick={() => onDecide('rejected')}>
            驳回
          </Button>
        </Space>
      )}
    </Card>
  );
}
