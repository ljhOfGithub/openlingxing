/** Thin fetch wrapper for the `{ ok, data }` envelope used by the API. */
export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, message: string, code = 'ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type QueryValue = string | number | boolean | null | undefined | string[] | number[];

export function buildQuery(params?: Record<string, QueryValue | QueryValue[]>): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) {
      for (const item of v) if (item !== undefined && item !== null && item !== '') sp.append(k, String(item));
    } else sp.append(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

type Options = Omit<RequestInit, 'body'> & { body?: unknown; params?: Record<string, QueryValue | QueryValue[]> };

let unauthorizedHandler: (() => void) | null = null;
let queryStringInjector: (() => Record<string, QueryValue>) | null = null;

/** Called when the API answers 401 – the auth store redirects to the login page. */
export function onUnauthorized(fn: () => void) {
  unauthorizedHandler = fn;
}

/** Lets the UI store add global parameters (e.g. the selected store) to every GET request. */
export function injectQuery(fn: () => Record<string, QueryValue>) {
  queryStringInjector = fn;
}

async function request<T>(method: string, path: string, opts: Options = {}): Promise<T> {
  const { body, params, headers, ...rest } = opts;
  const global: Record<string, QueryValue> = queryStringInjector && method === 'GET' ? queryStringInjector() : {};
  const url = path + buildQuery({ ...global, ...(params as Record<string, QueryValue>) });
  const init: RequestInit = { method, credentials: 'include', ...rest, headers: { Accept: 'application/json', ...(headers as Record<string, string>) } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new ApiError(0, err instanceof Error ? `网络错误：${err.message}` : '网络错误', 'NETWORK');
  }
  const text = await res.text();
  let json: { ok?: boolean; data?: T; error?: { code?: string; message?: string; details?: unknown } } | undefined;
  try {
    json = text ? (JSON.parse(text) as typeof json) : undefined;
  } catch {
    json = undefined;
  }
  if (res.status === 401) {
    unauthorizedHandler?.();
    throw new ApiError(401, json?.error?.message ?? '未登录或登录已过期', 'UNAUTHORIZED');
  }
  if (!res.ok || !json?.ok) {
    throw new ApiError(res.status, json?.error?.message ?? `请求失败 (${res.status})`, json?.error?.code ?? 'ERROR', json?.error?.details);
  }
  return json.data as T;
}

export const api = {
  get: <T>(path: string, params?: Options['params'], init?: Options) => request<T>('GET', path, { ...init, params }),
  post: <T>(path: string, body?: unknown, init?: Options) => request<T>('POST', path, { ...init, body }),
  put: <T>(path: string, body?: unknown, init?: Options) => request<T>('PUT', path, { ...init, body }),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, { body }),
  delete: <T>(path: string) => request<T>('DELETE', path),
  upload: <T>(path: string, file: File | Blob, fields?: Record<string, string>) => {
    const fd = new FormData();
    fd.append('file', file);
    for (const [k, v] of Object.entries(fields ?? {})) fd.append(k, v);
    return request<T>('POST', path, { body: fd });
  },
};

export interface PageData<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  summary?: Record<string, unknown>;
  [key: string]: unknown;
}

/** Download an export (`?export=1` endpoints) as a file in the browser. */
export async function downloadFile(path: string, filename: string, params?: Record<string, QueryValue>) {
  const url = path + buildQuery(params as Record<string, QueryValue>);
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new ApiError(res.status, '导出失败');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
