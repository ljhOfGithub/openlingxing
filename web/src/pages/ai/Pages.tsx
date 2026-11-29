import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Input, Select, Space, Typography } from 'antd';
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
    </PageContainer>
  );
}
