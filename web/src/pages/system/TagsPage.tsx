import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import type { DictEntry } from '@shared/dicts/sales';

interface TagRow {
  id: number;
  name: string;
  type: string;
  color: string;
  sort: number;
  notes: string;
}

export const TAG_TYPES: Record<string, DictEntry> = {
  product: { label: '产品标签', color: 'blue' },
  listing: { label: 'Listing 标签', color: 'cyan' },
  order: { label: '订单标签', color: 'geekblue' },
  performance: { label: '业绩标签', color: 'purple' },
  custom: { label: '自定义', color: 'default' },
};
export const TAG_COLORS = ['blue', 'green', 'red', 'orange', 'purple', 'cyan', 'geekblue', 'magenta', 'gold', 'volcano', 'lime', 'default'];

const typeOptions = Object.entries(TAG_TYPES).map(([value, v]) => ({ value, label: v.label }));
const colorOptions = TAG_COLORS.map((c) => ({ value: c, label: <Tag color={c}>{c}</Tag> }));

const columns: ColumnType<TagRow>[] = [
  { title: 'ID', dataIndex: 'id', width: 60 },
  { title: '名称', dataIndex: 'name', width: 200, render: (v: string, r) => <Tag color={r.color}>{v}</Tag> },
  { title: '类型', dataIndex: 'type', width: 140, render: (v: string) => <Tag bordered={false}>{TAG_TYPES[v]?.label ?? v}</Tag> },
  { title: '排序', dataIndex: 'sort', width: 80 },
  { title: '备注', dataIndex: 'notes', ellipsis: true },
];

export default function TagsPage() {
  return (
    <ResourcePage<TagRow>
      title="标签管理"
      desc="产品 / Listing / 订单 / 业绩标签，用于筛选、分摊与自定义统计"
      endpoint="/api/system/tags"
      perm="system:tag:read"
      writePerm="system:tag:write"
      columns={columns}
      defaultSort="type"
      searchFields={[{ name: 'type', label: '类型', type: 'select', options: typeOptions }]}
      formFields={[
        { name: 'name', label: '标签名称', type: 'text', required: true },
        { name: 'type', label: '类型', type: 'select', options: typeOptions, required: true, defaultValue: 'custom' },
        { name: 'color', label: '颜色', type: 'select', options: colorOptions, defaultValue: 'blue' },
        { name: 'sort', label: '排序', type: 'number', defaultValue: 0 },
        { name: 'notes', label: '备注', type: 'textarea', span: 24 },
      ]}
      disableExport
    />
  );
}
