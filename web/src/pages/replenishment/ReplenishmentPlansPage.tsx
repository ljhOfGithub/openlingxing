import { App, Table, Tag } from 'antd';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { DateTime } from '../../components/format.tsx';
import { api } from '../../api/client.ts';

type Plan = {
  id: number;
  plan_no: string;
  name: string;
  scope: string;
  channel: string;
  status: string;
  total_qty: number;
  skus: number;
  created_at: string;
  items: Array<{
    sku: string;
    sku_name: string;
    target_name: string;
    qty: number;
  }>;
};
const scopeLabels: Record<string, string> = {
  fba: 'FBA 店铺',
  local: '本地仓',
  overseas: '海外仓',
};
export default function ReplenishmentPlansPage() {
  const { message } = App.useApp();
  return (
    <ResourcePage<Plan>
      title="补货计划"
      desc="在补货建议中生成计划；本地仓按供应商和收货仓生成采购单，FBA 按店铺生成发货单，海外仓生成备货单。"
      endpoint="/api/replenishment/plans"
      perm="supply:replenishment:read"
      writePerm="supply:replenishment:write"
      disableCreate
      disableEdit
      disableExport
      hideDefaultActions
      defaultSort="-id"
      columns={[
        { title: '计划编号', dataIndex: 'plan_no', width: 150 },
        { title: '名称', dataIndex: 'name', width: 220 },
        {
          title: '范围',
          dataIndex: 'scope',
          render: (v: string) => scopeLabels[v],
        },
        { title: '商品数', dataIndex: 'skus' },
        { title: '总数量', dataIndex: 'total_qty' },
        {
          title: '状态',
          dataIndex: 'status',
          render: (v) => (
            <Tag color={v === 'converted' ? 'green' : 'blue'}>
              {v === 'converted' ? '已转换' : '待执行'}
            </Tag>
          ),
        },
        {
          title: '创建时间',
          dataIndex: 'created_at',
          render: (v: string) => <DateTime value={v} />,
        },
      ]}
      searchFields={[
        { name: 'keyword', label: '计划编号 / 名称', type: 'text' },
      ]}
      rowActions={(r, ctx) =>
        r.status !== 'open'
          ? []
          : [
              ...(r.scope === 'local' ||
              r.scope === 'fba' ||
              r.scope === 'overseas'
                ? [
                    {
                      label:
                        r.scope === 'local'
                          ? '生成采购单'
                          : r.scope === 'fba'
                            ? '生成 FBA 发货单'
                            : '生成海外仓备货单',
                      perm: 'supply:replenishment:write',
                      confirm: '确认转换计划？转换后不能重复执行。',
                      onClick: async () => {
                        const result = await api.post<{ created: number[] }>(
                          `/api/replenishment/plans/${r.id}/${r.scope === 'local' ? 'to-purchase' : r.scope === 'fba' ? 'to-shipment' : 'to-overseas'}`,
                          {},
                        );
                        message.success(
                          `已生成 ${result.created.length} 张草稿单据`,
                        );
                        ctx.refetch();
                      },
                    },
                  ]
                : []),
              {
                label: '删除',
                danger: true,
                perm: 'supply:replenishment:write',
                confirm: '确认删除此未执行计划？',
                onClick: () => ctx.remove(r),
              },
            ]
      }
      detail={(r) => (
        <Table
          size="small"
          rowKey={(_, i) => String(i)}
          dataSource={r.items}
          pagination={false}
          columns={[
            { title: 'SKU', dataIndex: 'sku' },
            { title: '品名', dataIndex: 'sku_name' },
            { title: '店铺 / 仓库', dataIndex: 'target_name' },
            { title: '数量', dataIndex: 'qty' },
          ]}
        />
      )}
    />
  );
}
