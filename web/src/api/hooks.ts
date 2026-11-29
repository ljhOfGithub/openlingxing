import { useCallback, useMemo } from 'react';
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { api, buildQuery, downloadFile, type PageData, type QueryValue } from './client.ts';
import { useUiStore } from '../stores/auth.ts';

export interface ListParams {
  page: number;
  pageSize: number;
  sort?: string;
  [key: string]: QueryValue | undefined;
}

const RESERVED = ['page', 'pageSize', 'sort'];

/**
 * List page state lives in the URL so that refresh / back / sharing keeps the filters.
 * Returns the query result plus helpers to drive an antd Table.
 */
export function useListQuery<T>(endpoint: string, opts: { defaultSort?: string; defaultPageSize?: number; enabled?: boolean; extraParams?: Record<string, QueryValue> } = {}) {
  const storeId=useUiStore(s=>s.storeId);
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo<ListParams>(() => {
    const out: ListParams = { page: Number(searchParams.get('page')) || 1, pageSize: Number(searchParams.get('pageSize')) || opts.defaultPageSize || 20 };
    for (const [k, v] of searchParams.entries()) if (!RESERVED.includes(k) && v !== '') out[k] = v;
    if (searchParams.get('sort')) out.sort = searchParams.get('sort') ?? undefined;
    else if (opts.defaultSort) out.sort = opts.defaultSort;
    return out;
  }, [searchParams, opts.defaultPageSize, opts.defaultSort]);

  const filters = useMemo(() => {
    const f: Record<string, QueryValue> = {};
    for (const [k, v] of Object.entries(params)) if (!RESERVED.includes(k) && v !== undefined && v !== '') f[k] = v;
    return f;
  }, [params]);

  const update = useCallback(
    (patch: Record<string, QueryValue | undefined>) => {
      const next = new URLSearchParams(searchParams);
      const resetsPage = Object.keys(patch).some((k) => !RESERVED.includes(k));
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === null || v === '') next.delete(k);
        else next.set(k, String(v));
      }
      if (resetsPage) next.delete('page');
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const query = useQuery<PageData<T> | T[]>({
    queryKey: [endpoint, params, opts.extraParams,storeId],
    queryFn: () => api.get<PageData<T> | T[]>(endpoint, { ...params, ...opts.extraParams }),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
  });

  const setFilters = useCallback((f: Record<string, QueryValue | undefined>) => update(f), [update]);
  const resetFilters = useCallback(() => {
    const next = new URLSearchParams();
    for (const k of RESERVED) if (searchParams.has(k)) next.set(k, searchParams.get(k)!);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);
  const setPage = useCallback((page: number, pageSize?: number) => update({ page, pageSize }), [update]);
  const setSort = useCallback((sort: string | undefined) => update({ sort }), [update]);

  const exportUrl = useMemo(() => `${endpoint}${buildQuery({ ...params, ...opts.extraParams, export: '1' })}`, [endpoint, params, opts.extraParams]);

  const doExport = useCallback(
    async (filename: string, format: 'csv' | 'xlsx' = 'csv') => {
      await downloadFile(endpoint, `${filename}.${format}`, { ...params, ...opts.extraParams, export: '1', format });
    },
    [endpoint, params, opts.extraParams],
  );

  return {
    params,
    filters,
    query,
    data: query.data,
    // endpoints may return a plain array instead of a page envelope
    items: (Array.isArray(query.data) ? query.data : (query.data?.items ?? [])) as T[],
    total: Array.isArray(query.data) ? query.data.length : (query.data?.total ?? 0),
    summary: (Array.isArray(query.data) ? undefined : query.data?.summary) as Record<string, unknown> | undefined,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
    setFilters,
    resetFilters,
    setPage,
    setSort,
    exportUrl,
    doExport,
  };
}

export type ListQueryResult<T> = ReturnType<typeof useListQuery<T>>;

/** Simple GET query. */
export function useGet<T>(path: string, params?: Record<string, QueryValue>, enabled = true): UseQueryResult<T> {
  const storeId=useUiStore(s=>s.storeId);
  return useQuery<T>({ queryKey: [path, params,storeId], queryFn: () => api.get<T>(path, params), enabled, staleTime: 30_000 });
}

/** Options for a select: `{ value, label }[]` fetched from an endpoint. */
export function useOptions<T extends Record<string, unknown>>(path: string, opts: { valueKey?: keyof T & string; labelKey?: keyof T & string | string[]; params?: Record<string, QueryValue>; enabled?: boolean } = {}) {
  const valueKey = opts.valueKey ?? 'id';
  const labelKey = opts.labelKey ?? 'name';
  const q = useGet<T[] | PageData<T>>(path, opts.params, opts.enabled ?? true);
  const options = useMemo(
    () =>
      (Array.isArray(q.data) ? q.data : q.data?.items ?? []).map((item) => ({
        value: item[valueKey] as string | number,
        label: Array.isArray(labelKey) ? labelKey.map((k) => String(item[k] ?? '')).filter(Boolean).join(' · ') : String(item[labelKey] ?? ''),
        raw: item,
      })),
    [q.data, valueKey, labelKey],
  );
  return { options, isLoading: q.isLoading, data: Array.isArray(q.data) ? q.data : q.data?.items ?? [], refetch: q.refetch };
}
