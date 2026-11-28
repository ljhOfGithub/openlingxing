import { useCallback, useMemo, type ReactNode } from 'react';
import { Table, type TableProps } from 'antd';
import type { ColumnType } from 'antd/es/table';
import type { ListQueryResult } from '../api/hooks.ts';

export type SortableColumn<T> = ColumnType<T> & { sorter?: boolean | ColumnType<T>['sorter'] };

interface Props<T> {
  list: ListQueryResult<T>;
  columns: SortableColumn<T>[];
  rowKey?: string | ((row: T) => string | number);
  selectedRowKeys?: React.Key[];
  onSelectionChange?: (keys: React.Key[], rows: T[]) => void;
  onRowClick?: (row: T) => void;
  size?: 'small' | 'middle' | 'large';
  scrollX?: number | string | true;
  summary?: TableProps<T>['summary'];
  extraRowSelection?: TableProps<T>['rowSelection'];
  hidePagination?: boolean;
  sticky?: boolean;
}

/** antd Table wired to `useListQuery`: pagination + single-column sorting come from the URL. */
export function DataTable<T extends object>({ list, columns, rowKey = 'id', selectedRowKeys, onSelectionChange, onRowClick, size = 'small', scrollX = 'max-content', summary, extraRowSelection, hidePagination, sticky = true }: Props<T>) {
  const { params, setPage, setSort, isLoading, isFetching } = list;

  const onChange: NonNullable<TableProps<T>['onChange']> = useCallback(
    (pagination) => {
      setPage(pagination.current ?? 1, pagination.pageSize);
    },
    [setPage],
  );

  const keyedColumns = useMemo(
    () =>
      columns.map((col) => {
        if (!col.sorter) return col;
        const dataIndex = Array.isArray(col.dataIndex) ? col.dataIndex.join('.') : col.dataIndex;
        if (!dataIndex) return col;
        return {
          ...col,
          sorter: true,
          sortOrder: params.sort === dataIndex ? ('ascend' as const) : params.sort === `-${dataIndex}` ? ('descend' as const) : null,
          onHeaderCell: () => ({ onClick: () => setSort(params.sort === dataIndex ? `-${String(dataIndex)}` : String(dataIndex)) }),
        } as SortableColumn<T>;
      }),
    [columns, params.sort, setSort],
  );

  const rowSelection = onSelectionChange ? { selectedRowKeys, onChange: (keys: React.Key[], rows: T[]) => onSelectionChange(keys, rows), preserveSelectedRowKeys: false, ...extraRowSelection } : undefined;

  return (
    <Table<T>
      rowKey={rowKey}
      size={size}
      columns={keyedColumns}
      dataSource={list.items}
      loading={isLoading}
      sticky={sticky}
      rowSelection={rowSelection}
      rowClassName={(row) => (onRowClick ? 'clickable-row' : '')}
      onRow={(row) => ({ onClick: () => onRowClick?.(row) })}
      pagination={
        hidePagination ? false : {
          current: params.page,
          pageSize: params.pageSize,
          total: list.total,
          showSizeChanger: true,
          showQuickJumper: list.total > 200,
          pageSizeOptions: [10, 20, 50, 100, 200],
          showTotal: (t) => `共 ${t} 条`,
          size: 'small',
          onChange: (page, pageSize) => setPage(page, pageSize),
        }
      }
      onChange={onChange}
      scroll={{ x: scrollX }}
      summary={summary}
    />
  );
}
