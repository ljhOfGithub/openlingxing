import { formatCompact, formatDelta, formatMoney, formatNumber, formatPercent } from '@shared/utils';

export function Money({ value, currency = 'CNY', digits = 2, compact = false }: { value: number | null | undefined; currency?: string; digits?: number; compact?: boolean }) {
  if (compact) return <span>{formatCompact(value)}</span>;
  return <span className="mono" style={{ whiteSpace: 'nowrap' }}>{formatMoney(value, currency, digits)}</span>;
}

export function Num({ value, digits = 0 }: { value: number | null | undefined; digits?: number }) {
  return <span className="mono">{formatNumber(value, digits)}</span>;
}

export function Pct({ value, digits = 2, sign = false }: { value: number | null | undefined; digits?: number; sign?: boolean }) {
  return <span className="mono">{formatPercent(value, digits, sign)}</span>;
}

export function Delta({ value }: { value: number | null | undefined }) {
  const d = formatDelta(value);
  return <span className={`mono ${d.dir === 'up' ? 'up' : d.dir === 'down' ? 'down' : 'flat'}`}>{d.dir === 'up' ? '▲' : d.dir === 'down' ? '▼' : ''} {d.text}</span>;
}

export function DateTime({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="muted">-</span>;
  return <span className="mono" style={{ whiteSpace: 'nowrap' }}>{value.replace('T', ' ').slice(0, 16)}</span>;
}

export function DateOnly({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="muted">-</span>;
  return <span className="mono">{value.slice(0, 10)}</span>;
}
