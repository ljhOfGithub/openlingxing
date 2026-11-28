import { App, Button, Space, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage, type ResourceContext } from '../../components/ResourcePage.tsx';
import type { FieldDef } from '../../components/fields.ts';
import { DateTime } from '../../components/format.tsx';
import { DescriptionList, JsonView } from '../../components/DetailDrawer.tsx';
import { api } from '../../api/client.ts';
import { ORDER_RULE_TYPES } from '@shared/dicts/sales';

interface RuleRow {
  id: number;
  name: string;
  type: string;
  priority: number;
  conditions: Array<{ field: string; op: string; value: unknown }>;
  actions: Record<string, unknown>;
  enabled: boolean;
  hit_count: number;
  last_hit_at: string | null;
  platform: string | null;
}

const FIELDS: Record<string, string> = { total: '订单金额', qty: '商品数量', items_count: '商品行数', country: '国家', state: '州/省', ship_service_level: '配送级别', status: '订单状态', age_hours: '下单距今小时', weight_g: '重量(g)', platform: '平台' };
const OPS: Record<string, string> = { eq: '等于', ne: '不等于', gt: '大于', gte: '大于等于', lt: '小于', lte: '小于等于', in: '属于', contains: '包含', same_buyer: '同一买家(小时)' };

const columns: ColumnType<RuleRow>[] = [
  { title: '优先级', dataIndex: 'priority', width: 70, sorter: true },
  { title: '规则名称', dataIndex: 'name', render: (v: string, r: RuleRow) => (<div><div>{v}</div><div className="muted" style={{ fontSize: 11 }}>{r.conditions.map((c) => `${FIELDS[c.field] ?? c.field} ${OPS[c.op] ?? c.op} ${JSON.stringify(c.value)}`).join(' 且 ')}</div></div>) },
  { title: '类型', dataIndex: 'type', width: 120, render: (v: string) => <Tag color={ORDER_RULE_TYPES[v]?.color}>{ORDER_RULE_TYPES[v]?.label ?? v}</Tag> },
  { title: '状态', dataIndex: 'enabled', width: 80, render: (v: boolean) => (v ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>) },
  { title: '命中次数', dataIndex: 'hit_count', width: 90, align: 'right', sorter: true },
  { title: '最近命中', dataIndex: 'last_hit_at', width: 150, render: (v: string | null) => <DateTime value={v} /> },
];

const formFields: FieldDef[] = [
  { name: 'name', label: '规则名称', type: 'text', required: true, span: 16 },
  { name: 'priority', label: '优先级', type: 'number', defaultValue: 100, span: 8, help: '数字越小越先执行' },
  { name: 'type', label: '规则类型', type: 'select', options: Object.entries(ORDER_RULE_TYPES).map(([value, v]) => ({ value, label: v.label })), required: true, span: 12 },
  { name: 'enabled', label: '启用', type: 'switch', defaultValue: true, span: 12 },
  { name: 'platform', label: '适用范围', type: 'select', options: [{ value: 'fbm', label: '自发货 / 半托管订单' }], help: '留空表示所有订单', span: 24 },
  { name: 'conditions', label: '条件（JSON 数组）', type: 'json', span: 24, help: `[{"field":"total","op":"lte","value":25}]，字段：${Object.keys(FIELDS).join(' / ')}；运算符：${Object.keys(OPS).join(' / ')}` },
  { name: 'actions', label: '动作（JSON）', type: 'json', span: 24, help: '按类型不同：assign_shipping → {"shipping_method":"云途经济小包"}；assign_warehouse → {"warehouse_code":"US-NJ"}；flag_exception → {"exception":"late_ship","tag":"需跟进"}；auto_ship → {"carrier":"云途"}；merge → {"merge_by":"address"}；split → {"split_by":"listing"}' },
];

export default function OrderRulesPage() {
  const { message } = App.useApp();
  return (
    <ResourcePage<RuleRow>
      title="自发货订单规则"
      desc="订单同步后自动执行：合并 / 拆分 / 自动标发 / 分配仓库 / 分配物流 / 标记异常 / 打标签"
      endpoint="/api/sales/rules"
      perm="ops:order_rule:read"
      writePerm="ops:order_rule:write"
      defaultSort="priority"
      columns={columns}
      formFields={formFields}
      disableExport
      hideDefaultActions
      actionsColumnWidth={200}
      rowActions={(row, ctx) => [
        { label: '编辑', perm: 'ops:order_rule:write', onClick: () => ctx.openEdit(row) },
        {
          label: '立即执行',
          perm: 'ops:order_rule:write',
          confirm: `对当前所有待处理自发货订单执行「${row.name}」？`,
          onClick: async () => {
            const res = await api.post<Array<{ affected: number }>>(`/api/sales/rules/${row.id}/test`);
            message.success(res.length ? `命中 ${res[0]!.affected} 个订单` : '没有订单命中');
            ctx.refetch();
          },
        },
        {
          label: row.enabled ? '停用' : '启用',
          perm: 'ops:order_rule:write',
          onClick: async () => {
            await api.put(`/api/sales/rules/${row.id}`, { enabled: !row.enabled });
            ctx.refetch();
          },
        },
        { label: '删除', danger: true, perm: 'ops:order_rule:write', confirm: `删除规则「${row.name}」？`, onClick: () => ctx.remove(row) },
      ]}
      toolbar={({ refetch }) => (
        <Button
          size="small"
          onClick={async () => {
            const res = await api.post<Array<{ name: string; affected: number }>>('/api/sales/rules/apply');
            message.success(res.length ? `已执行 ${res.length} 条规则：${res.map((r) => `${r.name}（${r.affected}）`).join('，')}` : '没有订单命中任何规则');
            refetch();
          }}
        >
          对全部待处理订单执行规则
        </Button>
      )}
      stats={() => (
        <Space style={{ marginBottom: 10 }} wrap>
          {Object.entries(ORDER_RULE_TYPES).map(([k, v]) => (
            <Tag key={k} color={v.color}>
              {v.label}
            </Tag>
          ))}
        </Space>
      )}
      detail={(row) => (
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <DescriptionList
            column={3}
            items={[
              { label: '类型', value: <Tag color={ORDER_RULE_TYPES[row.type]?.color}>{ORDER_RULE_TYPES[row.type]?.label ?? row.type}</Tag> },
              { label: '优先级', value: row.priority },
              { label: '状态', value: row.enabled ? <Tag color="green">启用</Tag> : <Tag>停用</Tag> },
              { label: '命中次数', value: row.hit_count },
              { label: '最近命中', value: <DateTime value={row.last_hit_at} /> },
              { label: '适用范围', value: row.platform ?? '全部订单' },
            ]}
          />
          <div>
            <div className="muted">条件</div>
            <JsonView value={row.conditions} />
          </div>
          <div>
            <div className="muted">动作</div>
            <JsonView value={row.actions} />
          </div>
        </Space>
      )}
      detailTitle={(row) => row.name}
    />
  );
}
