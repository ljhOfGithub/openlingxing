import { Tag } from 'antd';
import { ResourcePage } from '../../components/ResourcePage.tsx';

interface TemplateRow {
  id: number;
  name: string;
  channel_id: number | null;
  channel_name: string | null;
  carrier_name: string | null;
  description: string | null;
  rules: Array<Record<string, unknown>>;
  is_default: boolean;
  enabled: boolean;
}

export default function FreightTemplatesPage() {
  return (
    <ResourcePage<TemplateRow>
      title="运费模板"
      desc="配置渠道与国家、重量规则；在运费试算中选择模板，按首条匹配规则计算折扣和附加费"
      endpoint="/api/logistics/freight-templates"
      perm="logistics:freight_template:read"
      writePerm="logistics:freight_template:write"
      columns={[
        {
          title: '模板名称',
          dataIndex: 'name',
          width: 240,
          render: (v: string, r: TemplateRow) => (
            <span>
              {v}
              {r.is_default ? (
                <Tag color="blue" style={{ marginLeft: 6 }}>
                  默认
                </Tag>
              ) : null}
            </span>
          ),
        },
        {
          title: '物流商 / 渠道',
          key: 'ch',
          width: 300,
          render: (_: unknown, r: TemplateRow) =>
            `${r.carrier_name ?? '-'} / ${r.channel_name ?? '任意渠道'}`,
        },
        {
          title: '规则',
          dataIndex: 'rules',
          render: (v: Array<Record<string, unknown>>) => (
            <span>
              {(v ?? []).length ? (
                v.map((rule, i) => (
                  <Tag key={i}>
                    {Object.entries(rule)
                      .map(
                        ([k, x]) =>
                          `${k}=${Array.isArray(x) ? x.join('/') : String(x)}`,
                      )
                      .join(' ')}
                  </Tag>
                ))
              ) : (
                <span className="muted">无附加规则</span>
              )}
            </span>
          ),
        },
        { title: '说明', dataIndex: 'description', ellipsis: true },
        {
          title: '状态',
          dataIndex: 'enabled',
          width: 80,
          render: (v: boolean) =>
            v ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
        },
      ]}
      searchFields={[{ name: 'keyword', label: '名称', type: 'text' }]}
      formFields={[
        {
          name: 'name',
          label: '模板名称',
          type: 'text',
          required: true,
          span: 16,
        },
        {
          name: 'channel_id',
          label: '渠道',
          type: 'remoteSelect',
          remote: {
            endpoint: '/api/logistics/channels/options',
            labelKey: 'label',
          },
        },
        { name: 'description', label: '说明', type: 'text', span: 24 },
        {
          name: 'rules',
          label: '规则（JSON 数组）',
          type: 'json',
          span: 24,
          help: '[{"countries":["US"],"max_weight_kg":2,"surcharge":5,"discount":0.1}]',
        },
        { name: 'is_default', label: '设为默认模板', type: 'switch', span: 8 },
        {
          name: 'enabled',
          label: '启用',
          type: 'switch',
          defaultValue: true,
          span: 8,
        },
      ]}
      defaultSort="-id"
      disableExport
    />
  );
}
