import { Tag } from 'antd';
import type { DictEntry } from '@shared/dicts/sales';

/** Render a status/enum value with the label + color from a dictionary. */
export function StatusTag({ dict, value, fallback }: { dict: Record<string, DictEntry>; value: string | null | undefined; fallback?: string }) {
  if (value === null || value === undefined || value === '') return <span className="muted">-</span>;
  const entry = dict[value];
  if (!entry) return <Tag>{fallback ?? value}</Tag>;
  return <Tag color={entry.color} style={{ marginInlineEnd: 0 }}>{entry.label}</Tag>;
}

export function Tags({ dict, values, fallback }: { dict: Record<string, DictEntry>; values: string[] | null | undefined; fallback?: string }) {
  if (!values?.length) return <span className="muted">-</span>;
  return (
    <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      {values.map((v) => (
        <StatusTag key={v} dict={dict} value={v} fallback={fallback} />
      ))}
    </span>
  );
}
