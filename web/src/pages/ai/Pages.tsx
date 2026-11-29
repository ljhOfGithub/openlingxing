import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Input, Select, Space, Typography, Table, Tag } from 'antd';
import { PageContainer } from '../../components/PageContainer.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
const pages: Record<string, [string, string]> = {
  content: ['AI 内容创作', 'listing'],
  'review-analysis': ['评论分析', 'review_analysis'],
  email: ['邮件助手', 'email_reply'],
  chat: ['AI 助手', 'chat'],
  'ask-data': ['AI 问数', 'ask_data'],
  ads: ['广告建议', 'ads'],
};
export default function AiPages() {
  const key = useLocation().pathname.split('/').at(-1)!;
  const [title, task] = pages[key]!;
  const { message } = App.useApp();
  const [prompt, setPrompt] = useState('');
  const [sku, setSku] = useState<number>();
  const [result, setResult] = useState<any>();
  const [busy, setBusy] = useState(false);
  const [translate, setTranslate] = useState(false);
  const skus = useOptions('/api/catalog/skus/options', {
    labelKey: ['sku', 'name'],
    enabled: key === 'content',
  });
  const status = useQuery({
    queryKey: ['ai-status'],
    queryFn: () => api.get<any>('/api/ai/status'),
  });
  const history = useQuery<any[]>({queryKey:['ai-history',key],queryFn:()=>api.get<any[]>('/api/ai/history')});
  return (
    <PageContainer
      title={title}
      desc="根据实际资料和权限范围内的数据生成草稿或建议；所有结果保留来源模式，不会自动发布或发送。"
    >
      <Alert
        showIcon
        type={status.data?.configured ? 'success' : 'info'}
        message={
          status.data?.configured
            ? `已配置模型：${status.data.model}`
            : '未配置模型：仅提供明确标注的本地规则和数据摘要，邮件翻译暂不可用。'
        }
        style={{ marginBottom: 16 }}
      />
      {key === 'content' && (
        <Select
          placeholder="选择 SKU"
          style={{ width: 400, marginBottom: 16 }}
          options={skus.options}
          onChange={setSku}
        />
      )}{' '}
      {key === 'email' && (
        <Select
          value={translate ? 'translate' : 'reply'}
          style={{ width: 180, marginBottom: 16 }}
          options={[
            { value: 'reply', label: '拟写回复' },
            { value: 'translate', label: '翻译邮件' },
          ]}
          onChange={(v) => setTranslate(v === 'translate')}
        />
      )}
      <Input.TextArea
        rows={7}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder={
          key === 'ask-data'
            ? '输入要查询的业务问题'
            : '输入任务要求或粘贴需要处理的资料'
        }
      />
      <Space style={{ margin: '16px 0' }}>
        <Button
          type="primary"
          loading={busy}
          disabled={!prompt || (key === 'content' && !sku)}
          onClick={async () => {
            setBusy(true);
            try {
              setResult(
                await api.post('/api/ai/run', {
                  task: key === 'email' && translate ? 'email_translate' : task,
                  prompt,
                  sku_id: sku,
                }),
              );
            } catch (e) {
              message.error((e as Error).message);
            } finally {
              setBusy(false);
              void history.refetch();
            }
          }}
        >
          开始处理
        </Button>
        {result && (
          <Button
            onClick={() => void navigator.clipboard.writeText(result.result)}
          >
            复制结果
          </Button>
        )}
      </Space>
      {result && (
        <>
          <Alert
            message={
              result.provider === 'local_rules'
                ? '结果来自本地规则与数据，未调用生成模型。'
                : `结果来自已配置模型 ${result.model}`
            }
            type="info"
          />
          <Typography.Paragraph
            style={{
              whiteSpace: 'pre-wrap',
              padding: 20,
              background: 'var(--surface,#fff)',
              marginTop: 16,
            }}
          >
            {result.result}
          </Typography.Paragraph>
        </>
      )}
      <Typography.Title level={4}>最近处理记录</Typography.Title>
      <Table
        size="small" rowKey="id" loading={history.isLoading}
        dataSource={(history.data ?? []).filter((row)=>row.task===task || (key==='email'&&row.task==='email_translate'))}
        scroll={{x:800}} pagination={{pageSize:5}}
        columns={[
          {title:'任务要求',dataIndex:'prompt',ellipsis:true,width:300},
          {title:'来源',dataIndex:'provider',width:140,render:(value:string)=><Tag>{value==='local_rules'?'本地规则':value==='configured_model'?'已配置模型':value}</Tag>},
          {title:'结果',dataIndex:'status',width:100,render:(value:string)=><Tag color={value==='succeeded'?'green':'red'}>{value==='succeeded'?'已完成':'失败'}</Tag>},
          {title:'时间',dataIndex:'created_at',width:200,render:(value:string)=>new Date(value).toLocaleString('zh-CN')},
          {title:'操作',width:100,render:(_:unknown,row:any)=><Button type="link" onClick={()=>row.status==='succeeded'?setResult(row):message.error(row.error ?? '任务失败')}>查看结果</Button>},
        ]}
      />
    </PageContainer>
  );
}
