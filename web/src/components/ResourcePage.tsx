import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { App, Button, Popconfirm, Space, Tooltip, Upload } from 'antd';
import { DeleteOutlined, DownloadOutlined, EditOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { PageContainer } from './PageContainer.tsx';
import { SearchForm, type Filters } from './SearchForm.tsx';
import { DataTable, type SortableColumn } from './DataTable.tsx';
import { EntityForm } from './EntityForm.tsx';
import { DetailDrawer } from './DetailDrawer.tsx';
import { PermissionGate, useCan } from './PermissionGate.tsx';
import { useListQuery, type ListQueryResult } from '../api/hooks.ts';
import type { FieldDef, SearchFieldDef } from './fields.ts';
import type { PageData, QueryValue } from '../api/client.ts';
import { api,buildQuery } from '../api/client.ts';
import { useAuthStore } from '../stores/auth.ts';

export interface RowAction<T> {
  label: ReactNode;
  danger?: boolean;
  perm?: string;
  hidden?: boolean;
  confirm?: string | false;
  onClick: (row: T) => void | Promise<void>;
}

export interface BatchAction<T> {
  label: ReactNode;
  perm?: string;
  confirm?: string;
  onClick: (rows: T[]) => void | Promise<void>;
}

export interface ResourceContext<T> {
  refetch: () => void;
  openEdit: (row: T) => void;
  openDetail: (row: T) => void;
  remove: (row: T) => Promise<void>;
  setSelected: (rows: T[]) => void;
  list: ListQueryResult<T>;
}

export interface ResourcePageProps<T extends object> {
  title: ReactNode;
  desc?: ReactNode;
  endpoint: string;
  perm?: string;
  writePerm?: string;
  deletePerm?: string;
  columns: SortableColumn<T>[];
  searchFields?: SearchFieldDef[];
  formFields?: FieldDef[];
  rowKey?: string | ((row: T) => string | number);
  defaultSort?: string;
  defaultPageSize?: number;
  actionsColumnWidth?: number;
  /** add an actions column; receives the row and a context */
  rowActions?: (row: T, ctx: ResourceContext<T>) => RowAction<T>[];
  /** hide the built-in edit/delete actions */
  hideDefaultActions?: boolean;
  batchActions?: BatchAction<T>[] | ((ctx: ResourceContext<T>) => BatchAction<T>[]);
  toolbar?: ReactNode | ((ctx: ResourceContext<T>) => ReactNode);
  /** render stat cards above the table; `data` is the full page payload (summary + module extras) */
  stats?: (summary: Record<string, unknown> | undefined, data: PageData<T> | undefined) => ReactNode;
  detail?: (row: T, ctx: ResourceContext<T>) => ReactNode;
  detailTitle?: (row: T) => ReactNode;
  detailWidth?: number;
  createTitle?: ReactNode;
  editTitle?: (row: T) => ReactNode;
  transformSubmit?: (body: Record<string, unknown>, initial: Record<string, unknown> | null) => Record<string, unknown>;
  extraParams?: Record<string, QueryValue>;
  disableCreate?: boolean;
  disableEdit?: boolean;
  disableDelete?: boolean;
  disableExport?: boolean;
  exportName?: string;
  importConfig?: { title: string; params?: Record<string, string>; template?: string[]; help?: string };
  onRowClick?: (row: T) => void;
  beforeCreate?: () => void;
  emptyText?: string;
  children?: ReactNode;
}

/**
 * Generic list page: filter bar + stats + table + create/edit modal + detail drawer +
 * CSV/XLSX export + file import – all driven by declarative field/column definitions.
 */
export function ResourcePage<T extends object>(props: ResourcePageProps<T>) {
  const {
    title,
    desc,
    endpoint,
    perm,
    writePerm,
    deletePerm,
    columns,
    searchFields = [],
    formFields,
    rowKey = 'id',
    defaultSort,
    defaultPageSize,
    actionsColumnWidth = 150,
    rowActions,
    hideDefaultActions,
    batchActions,
    toolbar,
    stats,
    detail,
    detailTitle,
    detailWidth,
    createTitle,
    editTitle,
    transformSubmit,
    extraParams,
    disableCreate,
    disableEdit,
    disableDelete,
    disableExport,
    exportName,
    importConfig,
    onRowClick,
    emptyText,
    children,
  } = props;
  const { message, modal } = App.useApp();
  const canCreate = useCan(writePerm ?? perm ?? '');
  const canEdit = useCan(writePerm ?? perm ?? '');
  const canDelete = useCan(deletePerm ?? writePerm ?? perm ?? '');
  const list = useListQuery<T>(endpoint, { defaultSort, defaultPageSize, extraParams });
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [detailRow, setDetailRow] = useState<T | null>(null);
  const [selected, setSelected] = useState<T[]>([]);
  const [importing, setImporting] = useState(false);

  const ctx = useMemo<ResourceContext<T>>(
    () => ({
      refetch: () => void list.refetch(),
      openEdit: (row) => {
        setEditing(row as Record<string, unknown>);
        setFormOpen(true);
      },
      openDetail: (row) => setDetailRow(row),
      remove: async (row) => {
        const id = (row as Record<string, unknown>)[typeof rowKey === 'string' ? rowKey : 'id'];
        await api.delete(`${endpoint}/${id}`);
        message.success('已删除');
        list.refetch();
      },
      setSelected,
      list,
    }),
    [endpoint, rowKey, list, message],
  );

  const removeDefault = (row: T) =>
    modal.confirm({
      title: '确认删除？',
      content: '删除后无法恢复。',
      okButtonProps: { danger: true },
      okText: '删除',
      cancelText: '取消',
      onOk: () => ctx.remove(row),
    });

  const runAction = (row: T, action: RowAction<T>) => {
    if (action.confirm) {
      modal.confirm({ title: action.confirm, okText: '确定', cancelText: '取消', okButtonProps: action.danger ? { danger: true } : undefined, onOk: () => action.onClick(row) });
    } else void action.onClick(row);
  };

  const keyedColumns = useMemo(() => {
    const cols: SortableColumn<T>[] = [...columns];
    if (rowActions) {
      cols.push({
        title: '操作',
        key: '__actions',
        fixed: 'right',
        width: actionsColumnWidth,
        render: (_: unknown, row: T) => {
          const actions = [...(rowActions?.(row, ctx) ?? [])].filter((a) => !a.hidden && (!a.perm || useCanFor(a.perm)));
          if (!hideDefaultActions && !disableEdit && canEdit && formFields) actions.push({ label: '编辑', onClick: (r) => ctx.openEdit(r) });
          if (!hideDefaultActions && canDelete && !disableDelete) actions.push({ label: '删除', danger: true, perm: deletePerm ?? writePerm ?? perm, confirm: '确认删除这条记录？', onClick: (r) => ctx.remove(r) });
          return (
            <Space size={4} wrap onClick={(e) => e.stopPropagation()}>
              {actions.slice(0, 6).map((a, i) => (
                <Button key={i} type="link" size="small" danger={a.danger} onClick={() => runAction(row, a)}>
                  {a.label}
                </Button>
              ))}
              {actions.length > 6 && <span className="muted">+{actions.length - 6}</span>}
            </Space>
          );
        },
      });
    } else if (!hideDefaultActions && (canEdit || canDelete) && (formFields || !disableDelete)) {
      cols.push({
        title: '操作',
        key: '__actions',
        fixed: 'right',
        width: actionsColumnWidth,
        render: (_: unknown, row: T) => (
          <Space size={4} onClick={(e) => e.stopPropagation()}>
            {canEdit && formFields && !disableEdit && (
              <Button type="link" size="small" icon={<EditOutlined />} onClick={() => ctx.openEdit(row)}>
                编辑
              </Button>
            )}
            {canDelete && !disableDelete && (
              <Popconfirm title="确认删除这条记录？" okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => ctx.remove(row)}>
                <Button type="link" size="small" danger icon={<DeleteOutlined />}>
                  删除
                </Button>
              </Popconfirm>
            )}
          </Space>
        ),
      });
    }
    return cols;
  }, [columns, rowActions, hideDefaultActions, canEdit, canDelete, formFields, ctx, disableDelete, disableEdit, actionsColumnWidth, deletePerm, writePerm, perm]);

  const doImport = async (file: File) => {
    setImporting(true);
    try {
      const res = await api.upload<{ total: number; success: number; failed: number; errors: string[] }>(`${endpoint}/import${buildQuery(importConfig?.params)}`, file, importConfig?.params);
      if (res.failed) modal.warning({ title: `导入完成：成功 ${res.success}，失败 ${res.failed}`, content: <pre className="mono" style={{ maxHeight: 300, overflow: 'auto' }}>{res.errors.join('\n')}</pre> });
      else message.success(`导入成功 ${res.success} 条`);
      list.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const toolbarNode = typeof toolbar === 'function' ? toolbar(ctx) : toolbar;
  const batchActionsNode = typeof batchActions === 'function' ? batchActions(ctx) : batchActions;

  return (
    <PageContainer title={title} desc={desc}>
      {stats && stats(list.summary, Array.isArray(list.query.data) ? undefined : list.query.data)}
      {searchFields.length > 0 && <SearchForm fields={searchFields} filters={list.filters} onChange={list.setFilters} onReset={list.resetFilters} />}
      <div className="table-toolbar">
        <Space wrap>
          {batchActionsNode && selected.length > 0 && (
            <span className="muted">
              已选 {selected.length} 项
              {batchActionsNode.filter((b) => !b.perm || useCanFor(b.perm)).map((b, i) => (
                <Button
                  key={i}
                  size="small"
                  style={{ marginLeft: 8 }}
                  onClick={() => (b.confirm ? modal.confirm({ title: b.confirm, onOk: () => b.onClick(selected) }) : void b.onClick(selected))}
                >
                  {b.label}
                </Button>
              ))}
              <Button size="small" type="text" onClick={() => setSelected([])}>
                取消选择
              </Button>
            </span>
          )}
          {(!batchActionsNode || selected.length === 0) && toolbarNode}
          {batchActionsNode && selected.length === 0 && toolbarNode && <span />}
        </Space>
        <Space>
          {importConfig && canEdit && (
            <Upload accept=".csv,.xlsx,.xls" showUploadList={false} beforeUpload={(file) => { void doImport(file as File); return false; }} disabled={importing}>
              <Tooltip title={importConfig.help ?? '支持 CSV / Excel'}>
                <Button size="small" icon={<UploadOutlined />} loading={importing}>
                  导入
                </Button>
              </Tooltip>
            </Upload>
          )}
          {!disableExport && (
            <Space.Compact>
              <Button size="small" icon={<DownloadOutlined />} onClick={() => list.doExport(exportName ?? String(title))} loading={list.isFetching}>
                导出 CSV
              </Button>
              <Button size="small" onClick={() => list.doExport(exportName ?? String(title), 'xlsx')}>
                Excel
              </Button>
            </Space.Compact>
          )}
          {formFields && !disableCreate && canCreate && (
            <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => { setEditing(null); setFormOpen(true); }}>
              新建
            </Button>
          )}
        </Space>
      </div>
      <DataTable list={list} columns={keyedColumns} rowKey={rowKey} selectedRowKeys={selected.map((r) => (r as Record<string, unknown>)[typeof rowKey === 'string' ? rowKey : 'id'] as React.Key)} onSelectionChange={batchActionsNode ? (_k, rows) => setSelected(rows) : undefined} onRowClick={onRowClick ?? (detail ? (row) => setDetailRow(row) : undefined)} />
      {formFields && (
        <EntityForm
          open={formOpen}
          onClose={() => setFormOpen(false)}
          onSuccess={() => list.refetch()}
          endpoint={endpoint}
          title={editing ? editTitle?.((editing as unknown as T)) ?? `编辑${typeof title === 'string' ? title : ''}` : createTitle ?? `新建${typeof title === 'string' ? title : ''}`}
          fields={formFields}
          initial={editing}
          transform={transformSubmit}
        />
      )}
      {detail && detailRow && (
        <DetailDrawer open={!!detailRow} onClose={() => setDetailRow(null)} title={detailTitle?.(detailRow)} width={detailWidth}>
          {detail(detailRow, ctx)}
        </DetailDrawer>
      )}
      {children}
    </PageContainer>
  );
}

/** Imperative permission check for use inside render helpers (hooks can't be called there). */
function useCanFor(perm: string): boolean {
  return useAuthStore.getState().hasPerm(perm);
}
