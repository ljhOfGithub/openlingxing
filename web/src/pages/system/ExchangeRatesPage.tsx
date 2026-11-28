import { useState } from 'react';
import { App, Button, Form, InputNumber, Modal, Popconfirm, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { api } from '../../api/client.ts';
import { DateTime } from '../../components/format.tsx';
import { CURRENCIES } from '@shared/marketplaces';

interface RateRow {
  currency: string;
  rate: number;
  source: string;
  updated_at: string;
}

const columns: ColumnType<RateRow>[] = [
  { title: '币种', dataIndex: 'currency', width: 100, render: (v: string) => <Tag>{v}</Tag> },
  { title: '名称', key: 'name', width: 160, render: (_: unknown, r) => CURRENCIES[r.currency]?.name ?? '-' },
  { title: '汇率（1 单位 = ? CNY）', dataIndex: 'rate', width: 220, sorter: true, render: (v: number) => <span className="mono">{v}</span> },
  { title: '符号', key: 'symbol', width: 80, render: (_: unknown, r) => CURRENCIES[r.currency]?.symbol ?? '-' },
  { title: '来源', dataIndex: 'source', width: 120, render: (v: string) => <Tag bordered={false}>{v}</Tag> },
  { title: '更新时间', dataIndex: 'updated_at', render: (v: string) => <DateTime value={v} /> },
];

export default function ExchangeRatesPage() {
  const { message } = App.useApp();
  const [target, setTarget] = useState<RateRow | null>(null);
  const [form] = Form.useForm<{ rate: number }>();

  const save = async () => {
    if (!target) return;
    const { rate } = await form.validateFields();
    await api.put('/api/exchange-rates', { currency: target.currency, rate });
    message.success(`${target.currency} 汇率已更新为 ${rate}`);
    setTarget(null);
  };

  return (
    <>
      <ResourcePage<RateRow>
        title="币种汇率"
        desc="利润报表与回款折算人民币使用的汇率（CNY per 1 单位外币）"
        endpoint="/api/exchange-rates"
        perm="system:currency:read"
        writePerm="system:currency:write"
        rowKey="currency"
        columns={columns}
        defaultSort="currency"
        disableExport
        disableCreate
        disableDelete
        toolbar={({ refetch }) => (
          <Popconfirm
            title="恢复为内置默认汇率？"
            onConfirm={async () => {
              await api.post('/api/exchange-rates/sync');
              message.success('已恢复默认汇率');
              refetch();
            }}
          >
            <Button size="small">恢复默认</Button>
          </Popconfirm>
        )}
        rowActions={(row) => [
          {
            label: '修改',
            onClick: () => {
              form.setFieldsValue({ rate: row.rate });
              setTarget(row);
            },
          },
        ]}
      />
      <Modal open={!!target} onCancel={() => setTarget(null)} onOk={save} okText="保存" cancelText="取消" title={`修改 ${target?.currency ?? ''} 汇率`} destroyOnClose>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Form.Item name="rate" label="1 单位可兑换的人民币（CNY）" rules={[{ required: true, message: '请输入汇率' }]}>
            <InputNumber min={0.000001} step={0.0001} style={{ width: '100%' }} autoFocus />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
