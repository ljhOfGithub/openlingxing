import { CURRENCIES } from '../../../shared/marketplaces.ts';
import type { Db } from '../db/db.ts';
import { maybeJson } from '../lib/json.ts';

export function getSetting<T = Record<string, unknown>>(db: Db, key: string, fallback: T): T {
  const row = db.get<{ value: unknown }>('SELECT value FROM settings WHERE key = ?', key);
  if (!row || row.value === null || row.value === undefined) return fallback;
  return maybeJson<T>(row.value, fallback);
}

export function setSetting(db: Db, key: string, value: unknown, userId?: number): void {
  const existing = db.get('SELECT key FROM settings WHERE key = ?', key);
  if (existing) db.run('UPDATE settings SET value = ?, updated_at = ?, updated_by = ? WHERE key = ?', JSON.stringify(value), new Date().toISOString(), userId ?? null, key);
  else db.run('INSERT INTO settings (key, value, updated_by) VALUES (?, ?, ?)', key, JSON.stringify(value), userId ?? null);
}

/** Shallow-merge a patch into an existing object setting. */
export function patchSetting<T extends object>(db: Db, key: string, fallback: T, patch: Record<string, unknown>, userId?: number): T {
  const merged = { ...getSetting(db, key, fallback), ...patch } as T;
  setSetting(db, key, merged, userId);
  return merged;
}

export function settingKeys(): string[] {
  return ['company', 'finance', 'numbering', 'ops', 'ads', 'warnings', 'notifications'];
}

/** CNY per 1 unit of currency, falling back to the bundled default table. */
export function rateOf(db: Db, currency: string): number {
  if (currency === 'CNY') return 1;
  const row = db.get<{ rate: number }>('SELECT rate FROM exchange_rates WHERE currency = ?', currency.toUpperCase());
  if (row && row.rate > 0) return row.rate;
  return CURRENCIES[currency.toUpperCase()]?.rateToCny ?? 1;
}

export function toCny(db: Db, amount: number, currency: string): number {
  return amount * rateOf(db, currency);
}

export function exchangeRatesMap(db: Db): Record<string, number> {
  const rows = db.all<{ currency: string; rate: number }>('SELECT currency, rate FROM exchange_rates');
  const map: Record<string, number> = { CNY: 1 };
  for (const r of rows) map[r.currency] = r.rate;
  return map;
}
