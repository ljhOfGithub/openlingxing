import { Button, Card, Space, Table, Tabs, Tag } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { PageContainer } from '../../components/PageContainer.tsx';
import { DateTime } from '../../components/format.tsx';
import { JsonView } from '../../components/DetailDrawer.tsx';
import { useListQuery } from '../../api/hooks.ts';
import { downloadFile } from '../../api/client.ts';

interface ImportJob {
  id: number;
  type: string;
  filename: string;
  status: string;
  total: number;
  success: number;
  failed: number;
  errors: string[] | null;
  created_at: string;
  finished_at: string | null;
}

interface ExportTask {
  id: number;
  name: string;
  type: string;
  format: string;
  status: string;
  rows: number | null;
  file_path: string | null;
  created_at: string;
  finished_at: string | null;
}

export default function ImportExportsPage() {
  const imports = useListQuery<ImportJob>('/api/import-jobs', { defaultSort: '-id' });
  const exports = useListQuery<ExportTask>('/api/export-tasks', { defaultSort: '-id' });
  return (
    <PageContainer title="导入导出中心" desc="所有 CSV / Excel 导入导出任务的记录">
      <Card size="small" styles={{ body: { padding: 0 } }}>
        <Tabs
          items={[
            {
              key: 'imports',
              label: '导入记录',
              children: (
                <Table<ImportJob>
                  rowKey="id"
                  size="small"
                  dataSource={imports.items}
                  loading={imports.isLoading}
                  pagination={{ pageSize: 20, size: 'small' }}
                  columns={[
                    { title: '时间', dataIndex: 'created_at', width: 150, render: (v: string) => <DateTime value={v} /> },
                    { title: '类型', dataIndex: 'type', width: 140, render: (v: string) => <Tag>{v}</Tag> },
                    { title: '文件', dataIndex: 'filename', ellipsis: true },
                    { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => <Tag color={v === 'done' ? 'green' : 'orange'}>{v === 'done' ? '完成' : v}</Tag> },
                    { title: '总数', dataIndex: 'total', width: 80, align: 'right' },
                    { title: '成功', dataIndex: 'success', width: 80, align: 'right', render: (v: number) => <span style={{ color: '#16a34a' }}>{v}</span> },
                    { title: '失败', dataIndex: 'failed', width: 80, align: 'right', render: (v: number) => <span style={{ color: v ? '#dc2626' : undefined }}>{v}</span> },
                    { title: '错误', dataIndex: 'errors', render: (v: string[] | null) => (v?.length ? <JsonView value={v} maxHeight={120} /> : '-') },
                  ]}
                />
              ),
            },
            {
              key: 'exports',
              label: '导出记录',
              children: (
                <Table<ExportTask>
                  rowKey="id"
                  size="small"
                  dataSource={exports.items}
                  loading={exports.isLoading}
                  pagination={{ pageSize: 20, size: 'small' }}
                  columns={[
                    { title: '时间', dataIndex: 'created_at', width: 150, render: (v: string) => <DateTime value={v} /> },
                    { title: '名称', dataIndex: 'name', width: 200 },
                    { title: '来源', dataIndex: 'type', ellipsis: true, render: (v: string) => <span className="mono">{v}</span> },
                    { title: '格式', dataIndex: 'format', width: 80 },
                    { title: '行数', dataIndex: 'rows', width: 90, align: 'right' },
                    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => <Tag color={v === 'done' ? 'green' : 'orange'}>{v}</Tag> },
                    {
                      title: '下载',
                      key: 'download',
                      width: 100,
                      render: (_: unknown, r: ExportTask) => (r.file_path ? <Button size="small" icon={<DownloadOutlined />} onClick={() => void downloadFile(`/api/exports/${r.id}/download`, `${r.name}.csv`)}>下载</Button> : <span className="muted">浏览器直传</span>),
                    },
                  ]}
                />
              ),
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
}
