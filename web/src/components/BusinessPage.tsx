import { useState } from 'react';
import { App, Button, Space, Modal, Form } from 'antd';
import { ResourcePage, type ResourcePageProps } from './ResourcePage.tsx';
import { FieldControl, formValuesToBody } from './EntityForm.tsx';
import { DescriptionList } from './DetailDrawer.tsx';
import { PermissionGate } from './PermissionGate.tsx';
import { Money, DateTime, Num, Pct } from './format.tsx';
import { StatCard } from './StatCard.tsx';
import type { FieldDef, SearchFieldDef } from './fields.ts';
import { api } from '../api/client.ts';

export type BusinessRow = Record<string, any>;
export interface BusinessAction {
  label: string;
  path: string;
  perm?: string;
  fields?: FieldDef[];
  values?: BusinessRow;
  visible?: (row: BusinessRow) => boolean;
  download?: boolean;
}
export interface BusinessSpec {
  title: string;
  desc: string;
  endpoint: string;
  perm: string;
  writePerm?: string;
  fields?: FieldDef[];
  columns: Array<{
    key: string;
    label: string;
    kind?: 'money' | 'date' | 'number' | 'percent';
    width?: number;
  }>;
  search?: SearchFieldDef[];
  actions?: BusinessAction[];
  toolbarActions?: BusinessAction[];
  params?: Record<string, string | number | boolean>;
  disableCreate?: boolean;
  disableEdit?: boolean;
  readOnly?: boolean;
  exportable?: boolean;
  summary?: Array<{
    key: string;
    label: string;
    kind?: 'money' | 'number' | 'percent';
  }>;
  batchActions?: ResourcePageProps<BusinessRow>['batchActions'];
  importConfig?: ResourcePageProps<BusinessRow>['importConfig'];
}
export function BusinessPage({ spec }: { spec: BusinessSpec }) {
  const [actionForm] = Form.useForm();
  const { message } = App.useApp();
  const [pending, setPending] = useState<{
    action: BusinessAction;
    row: BusinessRow;
    refetch: () => void;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const perform = async (
    action: BusinessAction,
    row: BusinessRow,
    refetch: () => void,
    values: BusinessRow = {},
  ) => {
    const path = action.path.replace(':id', String(row.id ?? ''));
    setBusy(true);
    try {
      if (action.download) {
        const res = await fetch(path, { credentials: 'include' });
        if (!res.ok) throw new Error('导出失败');
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = `${spec.title}.${path.endsWith('/print') ? 'html' : path.endsWith('/run') ? 'json' : 'csv'}`;
        a.click();
        URL.revokeObjectURL(url);
      } else {
        await api.post(path, { ...action.values, ...values });
        message.success(`${action.label}成功`);
      }
      setPending(null);
      refetch();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '操作失败');
      throw e;
    } finally {
      setBusy(false);
    }
  };
  const render = (value: any, kind?: string, row?: BusinessRow) =>
    value === null || value === undefined ? (
      '-'
    ) : kind === 'money' ? (
      <Money value={value} currency={row?.currency ?? 'CNY'} />
    ) : kind === 'date' ? (
      <DateTime value={value} />
    ) : kind === 'number' ? (
      <Num value={value} />
    ) : kind === 'percent' ? (
      <Pct value={value} />
    ) : typeof value === 'object' ? (
      JSON.stringify(value)
    ) : (
      String(value)
    );
  return (
    <>
      <ResourcePage<BusinessRow>
        title={spec.title}
        desc={spec.desc}
        endpoint={spec.endpoint}
        perm={`${spec.perm}:read`}
        writePerm={spec.writePerm ?? `${spec.perm}:write`}
        formFields={spec.fields}
        extraParams={spec.params}
        disableCreate={spec.disableCreate || spec.readOnly || !spec.fields}
        disableEdit={spec.disableEdit || spec.readOnly || !spec.fields}
        disableDelete
        disableExport={!spec.exportable}
        defaultSort="-id"
        actionsColumnWidth={240}
        batchActions={spec.batchActions}
        importConfig={spec.importConfig}
        columns={spec.columns.map((col) => ({
          title: col.label,
          dataIndex: col.key,
          width: col.width ?? 140,
          ellipsis: true,
          render: (v: any, row: BusinessRow) => render(v, col.kind, row),
        }))}
        searchFields={
          spec.search ?? [{ name: 'keyword', label: '关键词', type: 'text' }]
        }
        stats={
          spec.summary
            ? (summary) => (
                <div className="stat-grid">
                  {spec.summary!.map((s) => (
                    <StatCard
                      key={s.key}
                      label={s.label}
                      value={render(summary?.[s.key], s.kind)}
                    />
                  ))}
                </div>
              )
            : undefined
        }
        toolbar={(ctx) => (
          <Space wrap>
            {spec.toolbarActions?.map((a) => (
              <PermissionGate
                key={a.label}
                perm={a.perm ?? spec.writePerm ?? `${spec.perm}:write`}
              >
                <Button
                  loading={busy}
                  onClick={() =>
                    a.fields
                      ? setPending({ action: a, row: {}, refetch: ctx.refetch })
                      : void perform(a, {}, ctx.refetch).catch(() => {})
                  }
                >
                  {a.label}
                </Button>
              </PermissionGate>
            ))}
          </Space>
        )}
        rowActions={(row, ctx) =>
          (spec.actions ?? [])
            .filter((a) => !a.visible || a.visible(row))
            .map((a) => ({
              label: a.label,
              perm: a.perm ?? spec.writePerm ?? `${spec.perm}:write`,
              confirm: a.fields || a.download ? false : `确认${a.label}？`,
              onClick: async () => {
                if (a.fields)
                  setPending({ action: a, row, refetch: ctx.refetch });
                else await perform(a, row, ctx.refetch);
              },
            }))
        }
        detail={(row) => (
          <DescriptionList
            items={spec.columns.map((c) => ({
              label: c.label,
              value: render(row[c.key], c.kind),
            }))}
          />
        )}
      />
      <Modal
        open={!!pending}
        title={pending?.action.label ?? ''}
        destroyOnHidden
        confirmLoading={busy}
        okText="确认"
        cancelText="取消"
        onCancel={() => setPending(null)}
        onOk={async () => {
          if (pending) {
            const values = await actionForm.validateFields();
            await perform(
              pending.action,
              pending.row,
              pending.refetch,
              formValuesToBody(values, pending.action.fields ?? []),
            );
          }
        }}
      >
        <Form
          key={`${pending?.action.label}-${pending?.row.id}`}
          form={actionForm}
          layout="vertical"
          preserve={false}
          initialValues={{
            ...Object.fromEntries(
              (pending?.action.fields ?? []).map((f) => [
                f.name,
                f.defaultValue,
              ]),
            ),
            ...pending?.action.values,
          }}
        >
          {(pending?.action.fields ?? []).map((f) => (
            <Form.Item
              key={f.name}
              name={f.name}
              label={f.label}
              rules={
                f.required
                  ? [{ required: true, message: `请填写${f.label}` }]
                  : []
              }
            >
              <FieldControl field={f} mode="create" />
            </Form.Item>
          ))}
        </Form>
      </Modal>
    </>
  );
}
export const storeField: FieldDef = {
  name: 'store_id',
  label: '店铺',
  type: 'remoteSelect',
  required: true,
  remote: { endpoint: '/api/system/stores/options' },
};
export const accountField: FieldDef = {
  name: 'account_id',
  label: '演示收款账户',
  type: 'remoteSelect',
  required: true,
  remote: { endpoint: '/api/finance/accounts', labelKey: 'name' },
};
