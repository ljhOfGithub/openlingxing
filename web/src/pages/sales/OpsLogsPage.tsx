import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import type { FieldDef, SearchFieldDef } from '../../components/fields.ts';
import { DateTime } from '../../components/format.tsx';
import { StatusTag } from '../../components/StatusTag.tsx';
import { OPS_LOG_TYPES, dictOptions } from '@shared/dicts/sales';

interface LogRow {
  id: number;
  listing_id: number | null;
  listing_title: { title: string; msku: string } | null;
  date: string;
  type: string;
  content: string;
  author_name: string | null;
  auto: boolean;
  images: string[];
}

const searchFields: SearchFieldDef[] = [
  { name: 'keyword', label: '关键词', type: 'text', placeholder: '日志内容' },
  { name: 'type', label: '类型', type: 'select', options: dictOptions(OPS_LOG_TYPES) },
  { name: 'date', label: '日期', type: 'dateRange', rangeKeys: ['from', 'to'] },
];

const formFields: FieldDef[] = [
  { name: 'listing_id', label: 'Listing', type: 'remoteSelect', remote: { endpoint: '/api/sales/listings/options', labelKey: ['msku', 'title'], search: true } },
  { name: 'date', label: '日期', type: 'date', required: true },
  { name: 'type', label: '类型', type: 'select', options: dictOptions(OPS_LOG_TYPES), defaultValue: 'note' },
  { name: 'content', label: '内容', type: 'textarea', required: true, span: 24 },
];

const columns: ColumnType<LogRow>[] = [
  { title: '日期', dataIndex: 'date', width: 110 },
  { title: 'Listing', key: 'listing', width: 260, render: (_: unknown, r: LogRow) => (r.listing_title ? (<div><div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.listing_title.title}</div><div className="muted mono" style={{ fontSize: 11 }}>{r.listing_title.msku}</div></div>) : '-') },
  { title: '类型', dataIndex: 'type', width: 100, render: (v: string) => <StatusTag dict={OPS_LOG_TYPES} value={v} /> },
  { title: '内容', dataIndex: 'content', ellipsis: true },
  { title: '记录人', dataIndex: 'author_name', width: 120, render: (v: string | null, r: LogRow) => (r.auto ? <Tag bordered={false}>系统自动</Tag> : v ?? '-') },
  { title: '记录时间', dataIndex: 'created_at', width: 150, render: (v: string) => <DateTime value={v} /> },
];

export default function OpsLogsPage() {
  return (
    <ResourcePage<LogRow>
      title="运营日志"
      desc="Listing 维度的调价、广告、库存、促销记录；与产品表现报表联动分析"
      endpoint="/api/sales/ops-logs"
      perm="tools:ops_log:read"
      writePerm="tools:ops_log:write"
      columns={columns}
      searchFields={searchFields}
      formFields={formFields}
      defaultSort="-date"
      exportName="ops-logs"
      disableEdit
    />
  );
}
