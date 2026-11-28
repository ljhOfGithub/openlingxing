/** Small dependency-free helpers shared by server and web. */

export function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export function round4(v: number): number {
  return Math.round((v + Number.EPSILON) * 10000) / 10000;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function sum<T>(items: readonly T[], pick: (t: T) => number | null | undefined): number {
  let total = 0;
  for (const it of items) {
    const v = pick(it);
    if (typeof v === 'number' && Number.isFinite(v)) total += v;
  }
  return total;
}

export function groupBy<T, K extends string | number>(items: readonly T[], key: (t: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const it of items) {
    const k = key(it);
    const bucket = map.get(k);
    if (bucket) bucket.push(it);
    else map.set(k, [it]);
  }
  return map;
}

/** Same as groupBy but keyed by several fields joined with "|". */
export function groupByMulti<T>(items: readonly T[], keys: (keyof T & string)[]): Map<string, T[]> {
  return groupBy(items, (t) => keys.map((k) => String((t as Record<string, unknown>)[k] ?? '')).join('|'));
}

export function percentChange(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous === 0) return null;
  return (current - previous) / Math.abs(previous);
}

export function pct(part: number, whole: number, digits = 2): number | null {
  if (!whole) return null;
  return round4(part / whole);
}

export function movingAverage(values: number[], window: number): number[] {
  return values.map((_, i) => {
    const slice = values.slice(Math.max(0, i - window + 1), i + 1);
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  });
}

// ── formatting ───────────────────────────────────────────────────────────

export function formatNumber(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatMoney(v: number | null | undefined, currency = 'CNY', digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  const symbols: Record<string, string> = { CNY: '¥', USD: '$', EUR: '€', GBP: '£', JPY: '¥' };
  const sym = symbols[currency] ?? `${currency} `;
  const digitsUsed = currency === 'JPY' ? 0 : digits;
  const abs = Math.abs(v);
  const body = abs.toLocaleString('en-US', { minimumFractionDigits: digitsUsed, maximumFractionDigits: digitsUsed });
  return `${v < 0 ? '-' : ''}${sym}${body}`;
}

export function formatCompact(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${sign}${(abs / 1e4).toFixed(2)}万`;
  return `${sign}${abs.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

export function formatPercent(v: number | null | undefined, digits = 2, withSign = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  const s = `${(v * 100).toFixed(digits)}%`;
  return withSign && v > 0 ? `+${s}` : s;
}

export function formatDelta(v: number | null | undefined): { text: string; dir: 'up' | 'down' | 'flat' } {
  if (v === null || v === undefined || !Number.isFinite(v)) return { text: '-', dir: 'flat' };
  const dir = v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
  return { text: `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%`, dir };
}

// ── dates ────────────────────────────────────────────────────────────────

export function ymd(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(date: string | Date, days: number): string {
  const d = typeof date === 'string' ? new Date(`${date}T00:00:00Z`) : new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86400000);
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** '2026-11-01..2026-11-30' → ['2026-11-01', '2026-11-30'] */
export function splitRange(range: string | null | undefined): [string, string] | null {
  if (!range) return null;
  const [a, b] = range.split('..');
  if (!a || !b) return null;
  return [a, b];
}

export function joinRange(a: string, b: string): string {
  return `${a}..${b}`;
}

// ── strings / misc ───────────────────────────────────────────────────────

export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export function pickFields<T extends Record<string, unknown>>(obj: T, fields: string[]): Partial<T> {
  const out: Partial<T> = {};
  for (const f of fields) if (f in obj) (out as Record<string, unknown>)[f] = obj[f];
  return out;
}

export function toNumber(v: unknown, fallback = 0): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

export function toArray<T>(v: T | T[] | null | undefined): T[] {
  if (v === null || v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

export function unique<T>(items: readonly T[]): T[] {
  return Array.from(new Set(items));
}

export function range(n: number, start = 0): number[] {
  return Array.from({ length: n }, (_, i) => i + start);
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** RFC-4180 CSV serialisation (callers prepend a UTF-8 BOM for Excel). */
export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
  const cols = columns ?? Object.keys(rows[0] ?? {});
  const esc = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.map(esc).join(',')];
  for (const row of rows) lines.push(cols.map((c) => esc(row[c])).join(','));
  return lines.join('\r\n');
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

/** Parse CSV with the first row as headers into objects. */
export function parseCsvRecords<T = Record<string, string>>(text: string): T[] {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const headers = rows[0]!.map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = (r[i] ?? '').trim();
    });
    return obj as T;
  });
}
