import { cloneElement, isValidElement, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { App, Col, DatePicker, Form, Input, InputNumber, Modal, Radio, Row, Select, Switch, Upload } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { FieldDef, OptionDef } from './fields.ts';
import { useOptions } from '../api/hooks.ts';
import { api } from '../api/client.ts';

const { TextArea } = Input;

/** Convert an API row into form values (dates → dayjs, JSON → text). */
export function rowToFormValues(row: Record<string, unknown> | undefined | null, fields: FieldDef[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = row?.[f.name];
    if (v === null || v === undefined) continue;
    if (f.type === 'date' || f.type === 'dateRange') out[f.name] = Array.isArray(v) ? v.map((x) => dayjs(String(x))) : dayjs(String(v));
    else if (f.type === 'json' || f.type === 'tags') out[f.name] = typeof v === 'string' ? v : JSON.stringify(v, null, 2);
    else out[f.name] = v;
  }
  return out;
}

/** Convert form values into an API body (dayjs → string, JSON text → object). */
export function formValuesToBody(values: Record<string, unknown>, fields: FieldDef[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    let v = values[f.name];
    if (v === undefined) continue;
    if (f.type === 'date' && v) v = dayjs(v as string).format('YYYY-MM-DD');
    else if (f.type === 'dateRange' && Array.isArray(v)) v = v.map((x) => dayjs(x as string).format('YYYY-MM-DD'));
    else if (f.type === 'json') {
      if (typeof v === 'string') {
        if (!v.trim()) continue;
        try {
          v = JSON.parse(v);
        } catch {
          throw new Error(`${f.label} 不是合法的 JSON`);
        }
      }
    } else if (f.type === 'tags') {
      if (typeof v === 'string') {
        if (!v.trim()) v = [];
        else v = v.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
      }
    } else if (v === null || v === '') v = null;
    out[f.name] = v;
  }
  return out;
}

function RadioGroup({ options }: { options: OptionDef[] }) {
  return <Radio.Group optionType="button" buttonStyle="solid" size="small" options={options} />;
}

interface FieldControlProps {
  field: FieldDef;
  mode: 'create' | 'edit';
  editing?: boolean;
  [key: string]: unknown;
}

export function FieldControl({ field, mode, editing, ...controlProps }: FieldControlProps) {
  const control = renderFieldControl({ field, mode, editing });
  return isValidElement(control) ? cloneElement(control as ReactElement<Record<string, unknown>>, controlProps) : control;
}

function renderFieldControl({ field, mode, editing }: { field: FieldDef; mode: 'create' | 'edit'; editing?: boolean }) {
  if (field.mode && field.mode !== 'both' && field.mode !== mode) return null;
  switch (field.type) {
    case 'textarea':
      return <TextArea rows={field.rows ?? 3} placeholder={field.placeholder} maxLength={2000} showCount />;
    case 'number':
    case 'numberRange':
      return <InputNumber style={{ width: '100%' }} min={field.min} max={field.max} precision={field.precision} placeholder={field.placeholder} step={field.precision ? 10 ** -field.precision : 1} />;
    case 'select':
    case 'switch':
      return field.type === 'switch' ? <Switch /> : <Select allowClear placeholder={field.placeholder ?? '请选择'} options={field.options} style={{ width: '100%' }} showSearch optionFilterProp="label" />;
    case 'date':
      return <DatePicker style={{ width: '100%' }} showTime={field.showTime} />;
    case 'dateRange':
      return <DatePicker.RangePicker style={{ width: '100%' }} />;
    case 'remoteSelect':
    case 'remoteMultiSelect':
      return <RemoteField field={field} />;
    case 'json':
      return <TextArea rows={6} className="mono" placeholder='{"key": "value"}' />;
    case 'tags':
      return <Select mode="tags" placeholder="输入后回车添加" tokenSeparators={[',', '，', ' ']} style={{ width: '100%' }} open={false} suffixIcon={null} />;
    case 'image':
      return <UploadListField />;
    case 'user':
      return <RemoteField field={{ ...field, type: 'remoteSelect', remote: field.remote ?? { endpoint: '/api/system/users/options', valueKey: 'id', labelKey: ['name', 'username'] } }} />;
    default:
      return <Input placeholder={field.placeholder} disabled={field.disabled && mode === 'edit'} />;
  }
}

function RemoteField({ field, ...controlProps }: { field: FieldDef; [key: string]: unknown }) {
  const remote = field.remote ?? { endpoint: '/api/system/stores/options' };
  const [keyword, setKeyword] = useState('');
  const { options, isLoading } = useOptions(remote.endpoint, { valueKey: remote.valueKey, labelKey: remote.labelKey, params: remote.search ? { keyword, limit: 50, ...remote.params } : remote.params });
  return (
    <Select
      {...controlProps}
      showSearch
      loading={isLoading}
      filterOption={!remote.search}
      optionFilterProp="label"
      onSearch={remote.search ? (v) => setKeyword(v) : undefined}
      mode={field.type === 'remoteMultiSelect' ? 'multiple' : undefined}
      allowClear
      placeholder={field.placeholder ?? '请选择'}
      options={options.map((o) => ({ value: o.value, label: o.label }))}
      style={{ width: '100%' }}
      notFoundContent={isLoading ? '加载中…' : '无匹配'}
    />
  );
}

function UploadListField({ value, onChange }: { value?: string[]; onChange?: (v: string[]) => void }) {
  const { message } = App.useApp();
  return (
    <Upload
      listType="picture-card"
      accept="image/*"
      beforeUpload={(file) => {
        if (file.type.startsWith('image/')) return true;
        message.error('请选择图片文件');
        return Upload.LIST_IGNORE;
      }}
      fileList={(value ?? []).map((url, i) => ({ uid: String(i), url, name: `image-${i}`, status: 'done' as const }))}
      onPreview={(file) => file.url && Modal.info({ title: '图片预览', icon: null, width: 720, content: <img src={file.url} alt="" style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain' }} /> })}
      customRequest={async ({ file, onSuccess, onError }) => {
        try {
          const res = await api.upload<{ url: string }>('/api/files/upload?purpose=image', file as File);
          onChange?.([...(value ?? []), res.url]);
          onSuccess?.(res);
        } catch (err) {
          message.error(err instanceof Error ? err.message : '上传失败');
          onError?.(err as Error);
        }
      }}
      onRemove={(f) => onChange?.((value ?? []).filter((u) => u !== f.url))}
    >
      <PlusOutlined />
    </Upload>
  );
}

/**
 * Create / edit modal generated from field definitions.
 * - `initial` holds the row being edited (undefined → create)
 * - submits POST to `endpoint` or PUT to `${endpoint}/${id}`
 */
export function EntityForm({ open, onClose, onSuccess, endpoint, title, fields, initial, width = 720, transform, extra, submitLabel, idKey = 'id' }: { open: boolean; onClose: () => void; onSuccess?: (row: Record<string, unknown>) => void; endpoint: string; title: ReactNode; fields: FieldDef[]; initial?: Record<string, unknown> | null; width?: number; transform?: (body: Record<string, unknown>, initial: Record<string, unknown> | null) => Record<string, unknown>; extra?: ReactNode; submitLabel?: string; idKey?: string }) {
  const [form] = Form.useForm<Record<string, unknown>>();
  const { message } = App.useApp();
  const [saving, setSaving] = useState(false);
  const editing = !!initial;
  const mode = editing ? 'edit' : 'create';

  useEffect(() => {
    if (!open) return;
    const values = rowToFormValues(initial, fields);
    for (const f of fields) if (values[f.name] === undefined && f.defaultValue !== undefined) values[f.name] = f.defaultValue;
    form.resetFields();
    form.setFieldsValue(values as Parameters<typeof form.setFieldsValue>[0]);
  }, [open, initial, fields, form]);

  const watchVisible = Form.useWatch([], form);
  const visibleFields = useMemo(() => fields.filter((f) => !f.visible || f.visible((watchVisible ?? {}) as Record<string, unknown>)), [fields, watchVisible]);

  const submit = async () => {
    const values = await form.validateFields();
    let body = formValuesToBody(values, fields);
    if (transform) body = transform(body, initial ?? null);
    setSaving(true);
    try {
      const row = editing && initial?.[idKey] ? await api.put<Record<string, unknown>>(`${endpoint}/${initial[idKey]}`, body) : await api.post<Record<string, unknown>>(endpoint, body);
      message.success(editing ? '已保存' : '已创建');
      onSuccess?.(row);
      onClose();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onCancel={onClose} onOk={submit} okText={submitLabel ?? (editing ? '保存' : '创建')} cancelText="取消" confirmLoading={saving} title={title} width={width} destroyOnClose forceRender>
      <Form form={form} layout="vertical" size="small" style={{ marginTop: 8 }}>
        <Row gutter={16}>
          {visibleFields.map((f) => (
            <Col key={f.name} span={f.span ?? 12}>
              <Form.Item name={f.name} label={f.label} rules={f.required ? [{ required: true, message: `请填写${f.label}` }] : []} help={f.help} valuePropName={f.type === 'switch' ? 'checked' : undefined} style={{ marginBottom: 10 }}>
                {f.render ? f.render(form) : <FieldControl field={f} mode={mode} editing={editing} />}
              </Form.Item>
            </Col>
          ))}
        </Row>
        {extra}
      </Form>
    </Modal>
  );
}
