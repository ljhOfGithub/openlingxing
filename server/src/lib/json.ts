/** JSON columns read through raw SQL come back as text – decode them with this. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function maybeJson<T = any>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

/** Parse the listed JSON columns of every row in place. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function decodeJson(rows: any[], columns: string[]): any[] {
  for (const row of rows) for (const col of columns) if (typeof row[col] === 'string') row[col] = maybeJson(row[col], row[col]);
  return rows;
}
