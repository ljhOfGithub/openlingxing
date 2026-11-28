import { useEffect, useState } from 'react';
import { App, Button, Card, Form, Input, InputNumber, Select, Space, Tabs } from 'antd';
import { PageContainer } from '../../components/PageContainer.tsx';
import { PermissionGate } from '../../components/PermissionGate.tsx';
import { api } from '../../api/client.ts';
import type { QueryValue } from '../../api/client.ts';

type Settings = Record<string, Record<string, unknown>>;
const KEYS: Array<{ key: string; label: string; fields: Array<{ name: string; label: string; type: 'text' | 'number' | 'select'; options?: Array<{ value: string | number; label: string }>; help?: string }> }> = [
  { key: 'company', label: '公司信息', fields: [
    { name: 'name', label: '公司名称', type: 'text' },
    { name: 'shortName', label: '简称', type: 'text' },
    { name: 'countryCode', label: '国家/地区', type: 'text' },
    { name: 'currency', label: '本位币', type: 'select', options: [{ value: 'CNY', label: 'CNY 人民币' }, { value: 'USD', label: 'USD 美元' }, { value: 'EUR', label: 'EUR 欧元' }] },
    { name: 'timezone', label: '时区', type: 'text' },
    { name: 'address', label: '地址', type: 'text' },
    { name: 'contact', label: '财务联系邮箱', type: 'text' },
  ] },
  { key: 'finance', label: '财务核算', fields: [
    { name: 'costMethod', label: '成本计价方式', type: 'select', options: [{ value: 'fifo', label: '先进先出（FIFO）' }, { value: 'moving_avg', label: '移动加权平均' }, { value: 'month_avg', label: '月末加权平均' }], help: '利润报表与库存货值的默认计价方式，报表中可临时切换' },
    { name: 'includeFirstLegInCost', label: '头程物流计入成本', type: 'select', options: [{ value: 'true', label: '是' }, { value: 'false', label: '否' }] },
    { name: 'allocateStoreFeesBy', label: '店铺费用分摊依据', type: 'select', options: [{ value: 'units', label: '按销量' }, { value: 'sales', label: '按销售额' }, { value: 'equal', label: '平均分摊' }] },
    { name: 'receivablePredictionDays', label: '回款预测天数', type: 'number' },
  ] },
  { key: 'ops', label: '运营', fields: [
    { name: 'defaultDateRangeDays', label: '默认日期范围（天）', type: 'number' },
    { name: 'orderReplySlaHours', label: '站内信回复时限（小时）', type: 'number' },
    { name: 'defaultSafetyStockDays', label: '默认安全库存天数', type: 'number' },
    { name: 'defaultTargetCoverDays', label: '默认目标备货天数', type: 'number' },
  ] },
  { key: 'ads', label: '广告', fields: [
    { name: 'defaultAcosTarget', label: '默认目标 ACOS（小数）', type: 'number' },
    { name: 'rulesCheckIntervalMinutes', label: '自动规则检查间隔（分钟）', type: 'number' },
  ] },
  { key: 'warnings', label: '预警', fields: [{ name: 'cooldownHours', label: '同一对象重复预警冷却（小时）', type: 'number' }] },
  { key: 'numbering', label: '单据编号前缀', fields: [
    { name: 'purchase_order', label: '采购单', type: 'text' }, { name: 'shipment', label: 'FBA 发货单', type: 'text' }, { name: 'transfer', label: '调拨单', type: 'text' }, { name: 'stocktaking', label: '盘点单', type: 'text' },
    { name: 'adjustment', label: '库存调整单', type: 'text' }, { name: 'first_leg', label: '头程物流单', type: 'text' }, { name: 'processing', label: '加工单', type: 'text' }, { name: 'service_ticket', label: '工单', type: 'text' },
  ] },
];

export default function SettingsPage() {
  const { message } = App.useApp();
  const [settings, setSettings] = useState<Settings>({});
  const [tab, setTab] = useState('company');
  useEffect(() => {
    api.get<Settings>('/api/settings').then(setSettings).catch(() => {});
  }, []);
  const [saving, setSaving] = useState(false);
  const save = (key: string, values: Record<string, QueryValue>) => {
    setSaving(true);
    api
      .put(`/api/settings/${key}`, values)
      .then(() => message.success('设置已保存'))
      .catch((err) => message.error(err instanceof Error ? err.message : '保存失败'))
      .finally(() => setSaving(false));
  };
  return (
    <PageContainer title="系统设置" desc="公司信息、财务核算、运营与广告参数；保存后立即生效">
      <Card size="small">
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={KEYS.map((k) => ({
            key: k.key,
            label: k.label,
            children: (
              <SettingForm key={`${k.key}-${JSON.stringify(settings[k.key] ?? {})}`} values={settings[k.key] ?? {}} fields={k.fields} saving={saving} onSave={(v) => save(k.key, v)} />
            ),
          }))}
        />
      </Card>
    </PageContainer>
  );
}

function SettingForm({ values, fields, saving, onSave }: { values: Record<string, unknown>; fields: (typeof KEYS)[number]['fields']; saving: boolean; onSave: (v: Record<string, QueryValue>) => void }) {
  const [form] = Form.useForm();
  const normalized = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === 'boolean' ? String(v) : v]));
  const submit = async () => {
    const raw = await form.validateFields();
    const out: Record<string, QueryValue> = {};
    for (const f of fields) {
      const v = raw[f.name];
      out[f.name] = f.options && (v === 'true' || v === 'false') ? v === 'true' : v;
    }
    onSave(out);
  };
  return (
    <Form form={form} layout="vertical" initialValues={normalized} style={{ maxWidth: 560 }}>
      {fields.map((f) => (
        <Form.Item key={f.name} name={f.name} label={f.label} help={f.help}>
          {f.type === 'select' ? <Select options={f.options} /> : f.type === 'number' ? <InputNumber style={{ width: '100%' }} step={f.name.includes('Acos') ? 0.01 : 1} /> : <Input />}
        </Form.Item>
      ))}
      <PermissionGate perm="system:setting:write">
        <Space>
          <Button type="primary" loading={saving} onClick={() => void submit()}>
            保存
          </Button>
          <Button onClick={() => form.resetFields()}>重置</Button>
        </Space>
      </PermissionGate>
    </Form>
  );
}
