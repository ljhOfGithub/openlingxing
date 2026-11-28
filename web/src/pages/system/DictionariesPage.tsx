import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { useGet } from '../../api/hooks.ts';

interface DictRow {
  id: number;
  type: string;
  code: string;
  label: string;
  color: string | null;
  sort: number;
  is_system: boolean;
}

export default function DictionariesPage() {
  const types = useGet<{ type: string; n: number }[]>('/api/system/dictionaries').data ?? [];
  const typeOptions = [...new Set(types.map((t) => t.type))].map((v) => ({ value: v, label: v }));
  const columns: ColumnType<DictRow>[] = [
    { title: '类型', dataIndex: 'type', width: 160, render: (v: string) => <Tag bordered={false} color="blue">{v}</Tag> },
    { title: '编码', dataIndex: 'code', width: 160, render: (v: string) => <span className="mono">{v}</span> },
    { title: '显示名', dataIndex: 'label', width: 160 },
    { title: '颜色', dataIndex: 'color', width: 100, render: (v: string | null) => (v ? <Tag color={v}>{v}</Tag> : '-') },
    { title: '排序', dataIndex: 'sort', width: 80 },
    { title: '系统预置', dataIndex: 'is_system', width: 90, render: (v: boolean) => (v ? <Tag>预置</Tag> : <Tag color="green">自定义</Tag>) },
  ];
  return (
    <ResourcePage<DictRow>
      title="数据字典"
      desc="费用分类、退货原因、工单类型等枚举的自定义扩展"
      endpoint="/api/system/dictionaries"
      perm="system:dict:read"
      writePerm="system:dict:write"
      columns={columns}
      defaultSort="type"
      searchFields={[{ name: 'type', label: '类型', type: 'select', options: typeOptions }]}
      formFields={[
        { name: 'type', label: '类型', type: 'text', required: true, help: '例如 fee_category / rma_reason', mode: 'create' },
        { name: 'code', label: '编码', type: 'text', required: true, mode: 'create' },
        { name: 'label', label: '显示名', type: 'text', required: true },
        { name: 'color', label: '颜色', type: 'select', options: ['default', 'blue', 'green', 'red', 'orange', 'purple', 'cyan', 'gold', 'magenta'].map((c) => ({ value: c, label: <Tag color={c}>{c}</Tag> })) },
        { name: 'sort', label: '排序', type: 'number', defaultValue: 0 },
      ]}
      disableExport
      rowActions={(row, ctx) => [
        { label: '编辑', onClick: () => ctx.openEdit(row), hidden: row.is_system },
        { label: '删除', danger: true, hidden: row.is_system, confirm: '删除该字典项？', onClick: () => ctx.remove(row) },
      ]}
    />
  );
}
