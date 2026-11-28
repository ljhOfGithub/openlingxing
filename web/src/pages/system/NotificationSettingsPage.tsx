import { App, Button, Select, Switch, Table, Tag } from 'antd';
import { PageContainer } from '../../components/PageContainer.tsx';
import { PermissionGate, useCan } from '../../components/PermissionGate.tsx';
import { useGet } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';

interface Row {
  event: string;
  channels: string[];
  recipients: number[];
  enabled: boolean;
  min_level: string;
}

const CHANNELS = [
  { value: 'in_app', label: '站内信' },
  { value: 'email', label: '邮件' },
  { value: 'wechat', label: '微信/企业微信' },
  { value: 'sms', label: '短信' },
  { value: 'webhook', label: 'Webhook' },
];

export default function NotificationSettingsPage() {
  const rows = useGet<Row[]>('/api/system/notification-settings');
  const { message } = App.useApp();
  const writable = useCan('system:notification_setting:write');
  const update = async (row: Row, patch: Partial<Row>) => {
    await api.put(`/api/system/notification-settings/${row.event}`, { ...row, ...patch });
    message.success('已保存');
    rows.refetch();
  };
  return (
    <PageContainer title="通知设置" desc="按事件配置通知渠道与最低级别；站内信始终可用，其它渠道需在环境变量中配置凭证">
      <Table<Row>
        rowKey="event"
        size="small"
        dataSource={rows.data ?? []}
        loading={rows.isLoading}
        pagination={false}
        columns={[
          { title: '事件', dataIndex: 'event', width: 220, render: (v: string) => <Tag>{v}</Tag> },
          {
            title: '通知渠道',
            dataIndex: 'channels',
            render: (v: string[], row) => (
              <Select mode="multiple" value={v} options={CHANNELS} style={{ minWidth: 320 }} onChange={(channels) => void update(row, { channels })} disabled={!writable} />
            ),
          },
          {
            title: '最低级别',
            dataIndex: 'min_level',
            width: 140,
            render: (v: string, row) => <Select value={v} options={[{ value: 'info', label: '全部' }, { value: 'warn', label: '警告及以上' }, { value: 'critical', label: '仅严重' }]} style={{ width: 130 }} onChange={(min_level) => void update(row, { min_level })} disabled={!writable} />,
          },
          {
            title: '启用',
            dataIndex: 'enabled',
            width: 80,
            render: (v: boolean, row) => <Switch size="small" checked={v} onChange={(enabled) => void update(row, { enabled })} disabled={!writable} />,
          },
        ]}
      />
      <div style={{ marginTop: 12 }}>
        <PermissionGate perm="system:notification_setting:write">
          <Button onClick={async () => { await api.post('/api/system/subscription/notify-test'); message.info('已发送一条测试站内信'); }}>
            发送测试通知
          </Button>
        </PermissionGate>
      </div>
    </PageContainer>
  );
}

