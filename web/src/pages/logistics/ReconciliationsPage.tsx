import { useState } from 'react';
import {
  App,
  Button,
  Form,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import {
  ResourcePage,
  type ResourceContext,
} from '../../components/ResourcePage.tsx';
import { DescriptionList } from '../../components/DetailDrawer.tsx';
import { Money } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { useOptions } from '../../api/hooks.ts';
import { api } from '../../api/client.ts';
import { FL_STATUS, RECON_STATUS, dictOptions } from '@shared/dicts/logistics';

interface ReconLine {
  order_no: string;
  chargeable_weight_kg: number;
  estimated: number;
  actual: number;
  tracking_no: string | null;
  status: string;
}
interface ReconRow {
  id: number;
  reconcil_no: string;
  carrier_id: number;
  carrier_name: string;
  period: string;
  status: string;
  line_count: number;
  estimated_total: number;
  actual_total: number;
  diff_total: number;
  lines: ReconLine[];
  notes: string | null;
  confirmed_at: string | null;
}

export default function ReconciliationsPage() {
  const { message } = App.useApp();
  const [genOpen, setGenOpen] = useState(false);
  const [genForm] = Form.useForm<{
    carrier_id: number;
    period: string;
    billed_total?: number;
  }>();
  const carriers = useOptions<{ id: number; name: string }>(
    '/api/logistics/carriers/options',
  );
  const generate = async () => {
    const v = await genForm.validateFields();
    await api.post('/api/logistics/reconciliations/generate', {
      ...v,
      billed_total: v.billed_total ?? undefined,
    });
    message.success('对账单已生成');
    setGenOpen(false);
  };
  const act = async (
    row: ReconRow,
    status: 'confirmed' | 'disputed' | 'closed',
    ctx: ResourceContext<ReconRow>,
  ) => {
    await api.post(`/api/logistics/reconciliations/${row.id}/status`, {
      status,
    });
    message.success('已更新');
    ctx.refetch();
  };
  const columns: ColumnType<ReconRow>[] = [
    {
      title: '对账单号',
      dataIndex: 'reconcil_no',
      width: 130,
      render: (v: string) => <span className="mono">{v}</span>,
    },
    { title: '物流商', dataIndex: 'carrier_name', width: 200 },
    { title: '账期', dataIndex: 'period', width: 90 },
    { title: '头程单数', dataIndex: 'line_count', width: 90, align: 'right' },
    {
      title: '预估费用',
      dataIndex: 'estimated_total',
      width: 120,
      align: 'right',
      render: (v: number) => <Money value={v} />,
    },
    {
      title: '账单金额',
      dataIndex: 'actual_total',
      width: 120,
      align: 'right',
      render: (v: number) => <Money value={v} />,
    },
    {
      title: '差异',
      dataIndex: 'diff_total',
      width: 130,
      render: (v: number, r: ReconRow) => {
        const pct = r.estimated_total ? (v / r.estimated_total) * 100 : 0;
        return (
          <span
            style={{
              color:
                Math.abs(pct) > 2
                  ? '#dc2626'
                  : Math.abs(pct) > 0.5
                    ? '#f97316'
                    : '#16a34a',
            }}
          >
            <Money value={v} />{' '}
            <span className="muted">
              ({pct > 0 ? '+' : ''}
              {pct.toFixed(1)}%)
            </span>
          </span>
        );
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v: string) => <StatusTag dict={RECON_STATUS} value={v} />,
    },
    {
      title: '确认时间',
      dataIndex: 'confirmed_at',
      width: 150,
      render: (v: string | null) =>
        v ? (
          <span className="mono">{v.slice(0, 16).replace('T', ' ')}</span>
        ) : (
          '-'
        ),
    },
  ];
  return (
    <>
      <ResourcePage<ReconRow>
        title="物流对账"
        desc="按物流商 / 账期汇总头程单的预估费用与物流商账单金额，计算估实差异并跟进异议"
        endpoint="/api/logistics/reconciliations"
        perm="logistics:reconciliation:read"
        writePerm="logistics:reconciliation:write"
        columns={columns}
        defaultSort="-period"
        exportName="logistics-reconciliations"
        hideDefaultActions
        actionsColumnWidth={220}
        searchFields={[
          { name: 'keyword', label: '关键词', type: 'text' },
          {
            name: 'status',
            label: '状态',
            type: 'select',
            options: dictOptions(RECON_STATUS),
          },
          {
            name: 'carrier_id',
            label: '物流商',
            type: 'remoteSelect',
            remote: { endpoint: '/api/logistics/carriers/options' },
          },
        ]}
        toolbar={() => (
          <PermissionGate perm="logistics:reconciliation:write">
            <Button
              size="small"
              type="primary"
              onClick={() => {
                genForm.resetFields();
                setGenOpen(true);
              }}
            >
              生成对账单
            </Button>
          </PermissionGate>
        )}
        rowActions={(row, ctx) => [
          ...(row.status === 'pending'
            ? [
                {
                  label: '确认无误',
                  onClick: () => act(row, 'confirmed', ctx),
                },
                {
                  label: '提出异议',
                  danger: true,
                  onClick: () => act(row, 'disputed', ctx),
                },
              ]
            : []),
          ...(['confirmed', 'disputed'].includes(row.status)
            ? [{ label: '关闭', onClick: () => act(row, 'closed', ctx) }]
            : []),
          ...(row.status === 'pending'
            ? [{ label: '删除', danger: true, onClick: () => ctx.remove(row) }]
            : []),
        ]}
        stats={(_s, data) => {
          const s = (data?.summary ?? {}) as {
            e?: number;
            a?: number;
            d?: number;
            pending?: number;
            disputed?: number;
          };
          return (
            <div className="stat-grid" style={{ marginBottom: 12 }}>
              <div className="stat-card">
                <div className="accent" style={{ background: '#2563eb' }} />
                <div className="label">预估费用</div>
                <div className="value" style={{ fontSize: 18 }}>
                  <Money value={s.e} compact />
                </div>
              </div>
              <div className="stat-card">
                <div className="accent" style={{ background: '#8b5cf6' }} />
                <div className="label">账单金额</div>
                <div className="value" style={{ fontSize: 18 }}>
                  <Money value={s.a} compact />
                </div>
              </div>
              <div className="stat-card">
                <div className="accent" style={{ background: '#f97316' }} />
                <div className="label">估实差异</div>
                <div className="value" style={{ fontSize: 18 }}>
                  <Money value={s.d} compact />
                </div>
              </div>
              <div className="stat-card">
                <div className="accent" style={{ background: '#dc2626' }} />
                <div className="label">待确认 / 有异议</div>
                <div className="value">
                  {s.pending ?? 0} / {s.disputed ?? 0}
                </div>
              </div>
            </div>
          );
        }}
        detail={(row) => (
          <Space direction="vertical" style={{ width: '100%' }} size="middle">
            <DescriptionList
              column={4}
              items={[
                { label: '物流商', value: row.carrier_name },
                { label: '账期', value: row.period },
                {
                  label: '状态',
                  value: <StatusTag dict={RECON_STATUS} value={row.status} />,
                },
                { label: '头程单数', value: row.line_count },
                {
                  label: '预估 / 账单',
                  value: (
                    <span>
                      <Money value={row.estimated_total} /> /{' '}
                      <Money value={row.actual_total} />
                    </span>
                  ),
                },
                { label: '差异', value: <Money value={row.diff_total} /> },
                { label: '备注', value: row.notes, span: 2 },
              ]}
            />
            <Table<ReconLine>
              size="small"
              rowKey="order_no"
              dataSource={row.lines}
              pagination={false}
              columns={[
                {
                  title: '头程单',
                  dataIndex: 'order_no',
                  render: (v: string) => <span className="mono">{v}</span>,
                },
                {
                  title: '计费重(kg)',
                  dataIndex: 'chargeable_weight_kg',
                  width: 100,
                  align: 'right',
                },
                {
                  title: '预估',
                  dataIndex: 'estimated',
                  width: 110,
                  align: 'right',
                  render: (v: number) => <Money value={v} />,
                },
                {
                  title: '实际/账单',
                  dataIndex: 'actual',
                  width: 110,
                  align: 'right',
                  render: (v: number) => <Money value={v} />,
                },
                {
                  title: '差异',
                  key: 'd',
                  width: 100,
                  align: 'right',
                  render: (_: unknown, l: ReconLine) => (
                    <Money value={l.actual - l.estimated} />
                  ),
                },
                {
                  title: '状态',
                  dataIndex: 'status',
                  width: 100,
                  render: (v: string) => (
                    <StatusTag dict={FL_STATUS} value={v} />
                  ),
                },
                {
                  title: '跟踪号',
                  dataIndex: 'tracking_no',
                  render: (v: string | null) =>
                    v ? <span className="mono">{v}</span> : '-',
                },
              ]}
            />
          </Space>
        )}
        detailTitle={(row) =>
          `对账单 ${row.reconcil_no} · ${row.carrier_name} ${row.period}`
        }
        detailWidth={1000}
      />
      <Modal
        open={genOpen}
        onCancel={() => setGenOpen(false)}
        onOk={() => void generate()}
        okText="生成"
        cancelText="取消"
        title="生成对账单"
        destroyOnClose
      >
        <Form
          form={genForm}
          layout="vertical"
          style={{ marginTop: 8 }}
          initialValues={{ period: new Date().toISOString().slice(0, 7) }}
        >
          <Form.Item
            name="carrier_id"
            label="物流商"
            rules={[{ required: true }]}
          >
            <Select options={carriers.options} loading={carriers.isLoading} />
          </Form.Item>
          <Form.Item
            name="period"
            label="账期 (YYYY-MM)"
            rules={[{ required: true }]}
          >
            <InputNumber style={{ width: '100%' }} disabled />
          </Form.Item>
          <Form.Item
            name="billed_total"
            label="物流商账单金额（留空 = 与系统实际费用一致）"
          >
            <InputNumber min={0} step={0.01} style={{ width: '100%' }} />
          </Form.Item>
          <span className="muted">
            汇总该物流商在账期内所有头程单的预估 /
            实际费用，与账单金额对比产生差异。
          </span>
        </Form>
      </Modal>
    </>
  );
}
