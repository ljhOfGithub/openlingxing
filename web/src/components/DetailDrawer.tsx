import { Descriptions, Drawer, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';

export interface DetailItem {
  label: string;
  value: ReactNode;
  span?: number;
}

export function DescriptionList({ items, column = 3, size = 'small', title }: { items: DetailItem[]; column?: number | Record<string, number>; size?: 'small' | 'middle' | 'default'; title?: ReactNode }) {
  return (
    <Descriptions title={title} column={column} size={size} bordered colon={false} labelStyle={{ width: 120, color: '#64748b', fontWeight: 500 }} styles={{ content: { whiteSpace: 'pre-wrap' } }}>
      {items.map((it, i) => (
        <Descriptions.Item key={`${it.label}-${i}`} label={it.label} span={it.span}>
          {it.value === null || it.value === undefined || it.value === '' ? <span className="muted">-</span> : it.value}
        </Descriptions.Item>
      ))}
    </Descriptions>
  );
}

export function JsonView({ value, maxHeight = 320 }: { value: unknown; maxHeight?: number }) {
  return (
    <pre className="mono" style={{ background: '#f8fafc', padding: 10, borderRadius: 6, maxHeight, overflow: 'auto', margin: 0 }}>
      {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}

export function KeyValueList({ items }: { items: Array<{ label: string; value: unknown }> }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {items.map((it) => (
        <Tag key={it.label}>
          {it.label}: {String(it.value ?? '-')}
        </Tag>
      ))}
    </div>
  );
}

export function DetailDrawer({ open, onClose, title, subtitle, width = 860, children, extra }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; width?: number; children: ReactNode; extra?: ReactNode }) {
  return (
    <Drawer open={open} onClose={onClose} width={Math.min(width, typeof window !== 'undefined' ? window.innerWidth - 40 : width)} title={<div><div>{title}</div>{subtitle && <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>{subtitle}</Typography.Text>}</div>} extra={extra} destroyOnClose>
      {children}
    </Drawer>
  );
}
