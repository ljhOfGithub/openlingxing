import { Button, Input, InputNumber, Select, Table } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { PlusOutlined } from '@ant-design/icons';
import { useOptions } from '../api/hooks.ts';

export interface LineItem {
  sku_id: number;
  qty: number;
  unit_cost?: number;
  price?: number;
  reason?: string;
  remark?: string;
  [key: string]: unknown;
}

interface Props {
  value?: LineItem[];
  onChange?: (v: LineItem[]) => void;
  /** show a unit cost / price column (key: 'unit_cost' | 'price') */
  costField?: 'unit_cost' | 'price';
  costLabel?: string;
  costFromSku?: boolean;
  showReason?: boolean;
  signed?: boolean;
  extraColumns?: ColumnType<LineItem>[];
}

/** Editable SKU line-item table used by document creation forms (stock docs, purchase orders, …). */
export function LineItemsEditor({ value, onChange, costField, costLabel = '单位成本 (CNY)', costFromSku = true, showReason, signed, extraColumns }: Props) {
  const items = value ?? [];
  const skus = useOptions<{ id: number; sku: string; name: string; unit_cost: number }>('/api/catalog/skus/options', { valueKey: 'id', labelKey: ['sku', 'name'], params: { limit: 1000 } });
  const update = (i: number, patch: Partial<LineItem>) => onChange?.(items.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  const columns: ColumnType<LineItem>[] = [
    {
      title: 'SKU',
      dataIndex: 'sku_id',
      width: 280,
      render: (v: number | undefined, _row: LineItem, i: number) => (
        <Select
          showSearch
          optionFilterProp="label"
          loading={skus.isLoading}
          value={v || undefined}
          style={{ width: '100%' }}
          options={skus.options}
          onChange={(id) => {
            const raw = skus.data.find((s) => s.id === id) as { unit_cost: number } | undefined;
            update(i, { sku_id: id, ...(costField && costFromSku ? { [costField]: raw?.unit_cost } : {}) });
          }}
          placeholder="选择 SKU"
        />
      ),
    },
    { title: signed ? '数量（正=入库 负=出库）' : '数量', dataIndex: 'qty', width: 150, render: (v: number | undefined, _row: LineItem, i: number) => <InputNumber min={signed ? undefined : 0.0001} value={v} onChange={(q) => update(i, { qty: Number(q) })} style={{ width: '100%' }} /> },
    ...(costField
      ? [{ title: costLabel, dataIndex: costField, width: 140, render: (v: number | undefined, _row: LineItem, i: number) => <InputNumber min={0} step={0.01} value={v} onChange={(c) => update(i, { [costField]: Number(c) })} style={{ width: '100%' }} /> } as ColumnType<LineItem>]
      : []),
    ...(showReason ? [{ title: '原因', dataIndex: 'reason', render: (v: string | undefined, _row: LineItem, i: number) => <Input value={v} onChange={(e) => update(i, { reason: e.target.value })} placeholder="原因" /> } as ColumnType<LineItem>] : []),
    ...(extraColumns ?? []),
    { title: '', width: 60, render: (_: unknown, __: LineItem, i: number) => <Button type="link" danger size="small" onClick={() => onChange?.(items.filter((_, idx) => idx !== i))}>删除</Button> },
  ];
  return (
    <div>
      <Table<LineItem> rowKey={(_, i) => String(i)} size="small" dataSource={items} columns={columns} pagination={false} locale={{ emptyText: '暂无商品' }} />
      <Button type="dashed" block icon={<PlusOutlined />} style={{ marginTop: 8 }} onClick={() => onChange?.([...items, { sku_id: 0, qty: 0 }])}>
        添加商品
      </Button>
    </div>
  );
}
