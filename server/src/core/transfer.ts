import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppContext } from '../lib/http.ts';
import { badRequest, currentUser } from '../lib/http.ts';
import { parseCsv, parseCsvRecords, toCsv } from '../../../shared/utils.ts';
import { parseXlsx, toXlsx, type SheetRow } from '../lib/xlsx.ts';
import { ROOT } from '../lib/config.ts';

export interface UploadedFile {
  filename: string;
  text: string;
  bytes: Uint8Array;
  mime: string;
}

/** Parse a multipart upload (`file` field) into text + bytes. */
export async function readUpload(c: AppContext, field = 'file'): Promise<UploadedFile> {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.parseBody()) as Record<string, unknown>;
  } catch {
    throw badRequest('无法解析上传内容，请使用 multipart/form-data');
  }
  const file = body[field];
  if (!file || typeof file === 'string') throw badRequest(`缺少上传文件字段 "${field}"`);
  const uploaded = file as File;
  const bytes = new Uint8Array(await uploaded.arrayBuffer());
  const filename = uploaded.name ?? 'upload';
  const isXlsx = /\.(xlsx|xls)$/i.test(filename);
  const text = isXlsx ? '' : new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return { filename, text, bytes, mime: uploaded.type };
}

/** Turn an uploaded CSV/XLSX into records keyed by the header row. */
export function uploadedRecords(upload: UploadedFile): Array<Record<string, string>> {
  const isXlsx = /\.(xlsx|xls)$/i.test(upload.filename) || upload.mime.includes('sheet') || upload.mime.includes('excel');
  if (isXlsx) return sheetToRecords(parseXlsx(upload.bytes));
  if (!upload.text.trim()) return [];
  return parseCsvRecords(upload.text);
}

export function sheetToRecords(rows: SheetRow[]): Array<Record<string, string>> {
  if (!rows.length) return [];
  const headers = (rows[0] ?? []).map((h) => String(h ?? '').trim());
  return rows.slice(1).map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = r[i] === null || r[i] === undefined ? '' : String(r[i]);
    });
    return obj;
  });
}

export interface ExportSpec {
  /** file name without extension */
  filename: string;
  columns: string[];
  /** header labels (same order as columns); defaults to `columns` */
  labels?: string[];
  rows: Array<Record<string, unknown>>;
  format?: 'csv' | 'xlsx';
}

/** Send rows as a CSV/XLSX download (`?format=xlsx` switches) and log the export in the export centre. */
export function exportData(c: AppContext, spec: ExportSpec): Response {
  const format = spec.format ?? ((c.req.query('format') === 'xlsx' ? 'xlsx' : 'csv') as 'csv' | 'xlsx');
  const labels = spec.labels ?? spec.columns;
  const db = c.get('db');
  try {
    db.insert('export_tasks', {
      name: spec.filename,
      type: c.req.path,
      params: Object.fromEntries(Object.entries(c.req.query()).filter(([k]) => k !== 'format')),
      format,
      status: 'done',
      rows: spec.rows.length,
      requested_by: currentUser(c).id,
      finished_at: new Date().toISOString(),
    });
  } catch {
    /* the export centre is best-effort */
  }
  if (format === 'xlsx') {
    const sheet: SheetRow[] = [labels, ...spec.rows.map((r) => spec.columns.map((col) => (r[col] === undefined || r[col] === null ? '' : r[col]) as SheetRow[number]))];
    return c.newResponse(toXlsx(sheet) as never, 200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${spec.filename}.xlsx`)}`,
    });
  }
  const labelled = spec.rows.map((r) => Object.fromEntries(spec.columns.map((col, i) => [labels[i] ?? col, r[col]])));
  return c.newResponse('\uFEFF' + toCsv(labelled, labels), 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${spec.filename}.csv`)}`,
  });
}

/** Save an export to disk (data/exports) and return the relative path. */
export function writeExportFile(name: string, content: string | Uint8Array, ext: 'csv' | 'xlsx'): string {
  const dir = path.join(ROOT, 'data', 'exports');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${name}.${ext}`);
  if (typeof content === 'string') writeFileSync(file, '\uFEFF' + content, 'utf8');
  else writeFileSync(file, content);
  return path.relative(ROOT, file);
}

export function uploadsDir(): string {
  const dir = path.join(ROOT, 'data', 'uploads');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export { parseCsv, parseCsvRecords };
