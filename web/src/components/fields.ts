/**
 * Declarative field definitions shared by SearchForm (filters) and EntityForm (create / edit).
 * Pages describe their filters and forms as data; the generic components render them.
 */
import type { ReactNode } from 'react';
import type { QueryValue } from '../api/client.ts';

export type SearchFieldType = 'text' | 'select' | 'remoteSelect' | 'dateRange' | 'numberRange' | 'switch' | 'date';

export interface OptionDef {
  value: string | number | boolean;
  label: ReactNode;
  color?: string;
}

export interface RemoteDef {
  endpoint: string;
  valueKey?: string;
  labelKey?: string | string[];
  params?: Record<string, QueryValue>;
  /** for keyword-search endpoints (e.g. /api/catalog/skus/options?keyword=) */
  search?: boolean;
}

export interface SearchFieldDef {
  name: string;
  label: string;
  type: SearchFieldType;
  placeholder?: string;
  options?: OptionDef[];
  remote?: RemoteDef;
  /** dateRange: [fromKey, toKey] – defaults to [name_from, name_to] */
  rangeKeys?: [string, string];
  /** numberRange: [minKey, maxKey] – defaults to [name_min, name_max] */
  numberKeys?: [string, string];
  width?: number;
}

export type FieldType = SearchFieldType | 'textarea' | 'number' | 'remoteMultiSelect' | 'json' | 'tags' | 'user' | 'image';

export interface FieldDef {
  name: string;
  label: string;
  type: FieldType;
  placeholder?: string;
  options?: OptionDef[];
  remote?: RemoteDef;
  required?: boolean;
  span?: number;
  defaultValue?: unknown;
  min?: number;
  max?: number;
  precision?: number;
  help?: string;
  mode?: 'create' | 'edit' | 'both';
  disabled?: boolean;
  showTime?: boolean;
  rows?: number;
  /** hide unless predicate(values) is true */
  visible?: (values: Record<string, unknown>) => boolean;
  /** custom control renderer (gets the antd Form instance) */
  render?: (form: unknown) => ReactNode;
}
