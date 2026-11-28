import { Button, Tag } from 'antd';
import { useNavigate } from 'react-router-dom';
import { PageContainer } from '../../components/PageContainer.tsx';
import { DataTable } from '../../components/DataTable.tsx';
import { useListQuery } from '../../api/hooks.ts';
import { DateTime } from '../../components/format.tsx';
import { useAuthStore } from '../../stores/auth.ts';
import { api } from '../../api/client.ts';

interface Notification {
  id: number;
  type: string;
  level: 'info' | 'warn' | 'critical';
  title: string;
  content: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

const levelColor: Record<string, string> = { info: 'blue', warn: 'orange', critical: 'red' };

export default function NotificationsPage() {
  const list = useListQuery<Notification>('/api/notifications', { defaultSort: '-created_at', defaultPageSize: 30 });
  const navigate = useNavigate();
  return (
    <PageContainer
      title="消息中心"
      extra={
        <Button
          onClick={async () => {
            await api.post('/api/notifications/read', { all: true });
            useAuthStore.setState((s) => ({ user: s.user ? { ...s.user, unread: 0 } : s.user }));
            list.refetch();
          }}
        >
          全部标记已读
        </Button>
      }
    >
      <DataTable<Notification>
        list={list}
        rowKey="id"
        onRowClick={(n) => {
          void api.post('/api/notifications/read', { ids: [n.id] });
          if (n.link) navigate(n.link);
        }}
        columns={[
          { title: '时间', dataIndex: 'created_at', width: 160, render: (v: string) => <DateTime value={v} /> },
          { title: '类型', dataIndex: 'type', width: 110, render: (v: string) => <Tag>{v}</Tag> },
          { title: '级别', dataIndex: 'level', width: 90, render: (v: string) => <Tag color={levelColor[v]}>{v === 'info' ? '通知' : v === 'warn' ? '警告' : '严重'}</Tag> },
          { title: '标题', dataIndex: 'title', render: (v: string, n: Notification) => (<span style={{ fontWeight: n.read_at ? 400 : 600 }}>{v}{n.content ? <span className="muted" style={{ marginLeft: 8 }}>{n.content}</span> : null}</span>) },
          { title: '状态', dataIndex: 'read_at', width: 90, render: (v: string | null) => (v ? <Tag>已读</Tag> : <Tag color="blue">未读</Tag>) },
        ]}
      />
    </PageContainer>
  );
}
