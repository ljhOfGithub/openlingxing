import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, Form, Input, InputNumber, Select, Space, Switch, DatePicker } from 'antd';
import { SearchOutlined, ReloadOutlined, DownOutlined, UpOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { SearchFieldDef } from './fields.ts';
import { useOptions } from '../api/hooks.ts';
import type { QueryValue } from '../api/client.ts';

export type Filters = Record<string, QueryValue | undefined>;

function RemoteSelect({ remote, value, onChange, allowClear }: { remote: NonNullable<SearchFieldDef['remote']>; value?: string | number; onChange?: (v: string | number | undefined) => void; allowClear?: boolean }) {
  const [keyword, setKeyword] = useState('');
  const { options, isLoading } = useOptions(remote.search ? `${remote.endpoint}` : remote.endpoint, { valueKey: remote.valueKey, labelKey: remote.labelKey, params: remote.search ? { keyword, limit: 50, ...remote.params } : remote.params });
  return (
    <Select
      showSearch={!!remote.search}
      filterOption={!remote.search}
      optionFilterProp="label"
      onSearch={remote.search ? (v) => setKeyword(v) : undefined}
      loading={isLoading}
      value={value}
      onChange={onChange}
      allowClear={allowClear ?? true}
      placeholder="请选择"
      style={{ width: 200 }}
      options={options.map((o) => ({ value: o.value, label: o.label }))}
      notFoundContent={isLoading ? '加载中…' : '无匹配'}
    />
  );
}

function rangeKeys(f: SearchFieldDef): [string, string] {
  return f.rangeKeys ?? [`${f.name}_from`, `${f.name}_to`];
}
function numberKeys(f: SearchFieldDef): [string, string] {
  return f.numberKeys ?? [`${f.name}_min`, `${f.name}_max`];
}

/** Convert URL filter params into form values. */
export function filtersToValues(fields: SearchFieldDef[], filters: Filters): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.type === 'dateRange') {
      const [a, b] = rangeKeys(f);
      if (filters[a] || filters[b]) values[f.name] = [filters[a] ? dayjs(String(filters[a])) : null, filters[b] ? dayjs(String(filters[b])) : null];
    } else if (f.type === 'numberRange') {
      const [a, b] = numberKeys(f);
      if (filters[a] !== undefined || filters[b] !== undefined) values[f.name] = [filters[a] !== undefined ? Number(filters[a]) : null, filters[b] !== undefined ? Number(filters[b]) : null];
    } else if (f.type === 'date') {
      if (filters[f.name]) values[f.name] = dayjs(String(filters[f.name]));
    } else if (filters[f.name] !== undefined && filters[f.name] !== '') values[f.name] = f.type === 'switch' ? filters[f.name] === '1' || filters[f.name] === true || filters[f.name] === 1 : filters[f.name];
  }
  return values;
}

/** Convert form values into URL filter params. */
export function valuesToFilters(fields: SearchFieldDef[], values: Record<string, unknown>): Filters {
  const out: Filters = {};
  for (const f of fields) {
    const v = values[f.name];
    if (f.type === 'dateRange') {
      const [a, b] = rangeKeys(f);
      if (Array.isArray(v) && v[0]) out[a] = dayjs(v[0]).format('YYYY-MM-DD');
      if (Array.isArray(v) && v[1]) out[b] = dayjs(v[1]).format('YYYY-MM-DD');
    } else if (f.type === 'numberRange') {
      const [a, b] = numberKeys(f);
      if (Array.isArray(v) && v[0] !== null && v[0] !== undefined) out[a] = Number(v[0]);
      if (Array.isArray(v) && v[1] !== null && v[1] !== undefined) out[b] = Number(v[1]);
    } else if (f.type === 'date') {
      if (v) out[f.name] = dayjs(v as string).format('YYYY-MM-DD');
    } else if (f.type === 'switch') {
      if (v) out[f.name] = '1';
    } else if (v !== undefined && v !== null && v !== '') out[f.name] = v as QueryValue;
  }
  return out;
}

function Control({ field }: { field: SearchFieldDef }) {
  switch (field.type) {
    case 'select':
      return <Select allowClear placeholder={field.placeholder ?? '全部'} style={{ width: field.width ?? 160 }} options={field.options} />;
    case 'remoteSelect':
      return field.remote ? <RemoteSelect remote={field.remote} /> : <Input />;
    case 'dateRange':
      return <DatePicker.RangePicker style={{ width: field.width ?? 240 }} allowClear />;
    case 'date':
      return <DatePicker style={{ width: field.width ?? 150 }} />;
    case 'numberRange':
      return (
        <Space.Compact>
          <InputNumber placeholder="最小" style={{ width: (field.width ?? 180) / 2 }} />
          <InputNumber placeholder="最大" style={{ width: (field.width ?? 180) / 2, borderLeft: 0 }} />
        </Space.Compact>
      );
    case 'switch':
      return <Switch />;
    default:
      return <Input allowClear placeholder={field.placeholder ?? '请输入'} style={{ width: field.width ?? 180 }} prefix={field.type === 'text' ? <SearchOutlined style={{ color: '#cbd5e1' }} /> : null} />;
  }
}

/**
 * Filter bar backed by URL params. `fields` describe the inputs; `filters` is the current
 * URL state (from useListQuery). Many fields collapse behind a "更多" toggle.
 */
export function SearchForm({ fields, filters, onChange, onReset, extra, initialValues }: { fields: SearchFieldDef[]; filters: Filters; onChange: (f: Filters) => void; onReset: () => void; extra?: ReactNode; initialValues?: Filters }) {
  const [expanded, setExpanded] = useState(false);
  const [form] = Form.useForm<Record<string, unknown>>();
  const values = useMemo(() => filtersToValues(fields, filters), [fields, filters]);
  useEffect(() => {
    form.setFieldsValue(values as Parameters<typeof form.setFieldsValue>[0]);
  }, [form, values]);
  const limit = 4;
  const visible = expanded ? fields : fields.slice(0, limit);
  const hasMore = fields.length > limit;

  const apply = (v: Record<string, unknown>) => onChange(valuesToFilters(fields, v));

  return (
    <Form form={form} layout="inline" className="filter-bar" initialValues={{ ...filtersToValues(fields, initialValues ?? {}), ...values }} onValuesChange={(_, all) => apply(all)}>
      {visible.map((f) => (
        <Form.Item key={f.name} name={f.name} label={f.label} valuePropName={f.type === 'switch' ? 'checked' : 'value'}>
          <Control field={f} />
        </Form.Item>
      ))}
      <Form.Item>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => { form.resetFields(); onReset(); }}>
            重置
          </Button>
          {hasMore && (
            <Button type="link" onClick={() => setExpanded(!expanded)} icon={expanded ? <UpOutlined /> : <DownOutlined />}>
              {expanded ? '收起' : '更多'}
            </Button>
          )}
          {extra}
        </Space>
      </Form.Item>
    </Form>
  );
}
