import { App, Button, Space, Switch, Table, Tag, Tooltip } from 'antd';
import { PlayCircleOutlined } from '@ant-design/icons';
import { PageContainer } from '../../components/PageContainer.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { DateTime } from '../../components/format.tsx';
import { useGet } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';

interface Job {
  job_key: string;
  name: string;
  interval_seconds: number;
  enabled: boolean;
  last_run_at: string | null;
  last_status: string | null;
  last_message: string | null;
  last_duration_ms: number | null;
  run_count: number;
  next_run_at: string | null;
  running: boolean;
}

const intervalText = (s: number) => (s >= 3600 ? `每 ${s / 3600} 小时` : s >= 60 ? `每 ${s / 60} 分钟` : s > 0 ? `每 ${s} 秒` : '仅手动');

export default function JobsPage() {
  const jobs = useGet<Job[]>('/api/jobs');
  const { message } = App.useApp();
  const run = async (job: Job) => {
    const res = await api.post<{ status: string; message: string; durationMs: number }>(`/api/jobs/${job.job_key}/run`);
    if (res.status === 'success') message.success(`「${job.name}」执行成功（${res.durationMs}ms）`);
    else message.warning(`「${job.name}」${res.status}：${res.message}`);
    jobs.refetch();
  };
  const toggle = async (job: Job, enabled: boolean) => {
    await api.put(`/api/jobs/${job.job_key}`, { enabled });
    jobs.refetch();
  };
  return (
    <PageContainer title="任务调度" desc="后台定时任务：数据同步、广告自动规则、预警检测、回款预测等">
      <Table<Job>
        rowKey="job_key"
        size="small"
        dataSource={jobs.data ?? []}
        loading={jobs.isLoading}
        pagination={false}
        columns={[
          { title: '任务', dataIndex: 'name', render: (v: string, r: Job) => (<div><div>{v}</div><div className="muted mono" style={{ fontSize: 11 }}>{r.job_key}</div></div>) },
          { title: '频率', key: 'interval', width: 120, render: (_: unknown, r: Job) => intervalText(r.interval_seconds) },
          { title: '启用', dataIndex: 'enabled', width: 80, render: (v: boolean, r: Job) => <Switch size="small" checked={v} onChange={(enabled) => void toggle(r, enabled)} /> },
          { title: '最近执行', dataIndex: 'last_run_at', width: 150, render: (v: string) => <DateTime value={v} /> },
          { title: '结果', dataIndex: 'last_status', width: 90, render: (v: string | null) => (v ? <Tag color={v === 'success' ? 'green' : v === 'failed' ? 'red' : 'default'}>{v}</Tag> : <Tag>未执行</Tag>) },
          { title: '耗时', dataIndex: 'last_duration_ms', width: 90, render: (v: number | null) => (v !== null ? `${v}ms` : '-') },
          { title: '累计', dataIndex: 'run_count', width: 70, align: 'right' },
          { title: '消息', dataIndex: 'last_message', ellipsis: true },
          {
            title: '操作',
            key: 'run',
            width: 100,
            render: (_: unknown, r: Job) => (
              <PermissionGate perm="system:job:write">
                <Tooltip title={r.running ? '执行中…' : '立即执行'}>
                  <Button size="small" icon={<PlayCircleOutlined />} loading={r.running} onClick={() => void run(r)}>
                    执行
                  </Button>
                </Tooltip>
              </PermissionGate>
            ),
          },
        ]}
      />
    </PageContainer>
  );
}
