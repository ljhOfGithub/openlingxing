import { useLocation } from 'react-router-dom';
import {
  BusinessPage,
  type BusinessSpec,
} from '../../components/BusinessPage.tsx';
export default function WarningPages() {
  const rules = useLocation().pathname.endsWith('/rules');
  const spec: BusinessSpec = rules
    ? {
        title: '预警规则',
        desc: '35 种模型覆盖库存、Listing、订单、财务和店铺授权；阈值可按业务需要调整。',
        endpoint: '/api/warnings/rules',
        perm: 'system:warning_rule',
        columns: [
          { key: 'name', label: '规则名称', width: 240 },
          { key: 'model_code', label: '模型代码' },
          { key: 'threshold', label: '阈值' },
          { key: 'enabled', label: '启用' },
          { key: 'level', label: '级别' },
        ],
        fields: [
          { name: 'name', label: '规则名称', type: 'text', required: true },
          {
            name: 'model_code',
            label: '模型',
            type: 'remoteSelect',
            required: true,
            remote: {
              endpoint: '/api/warnings/models',
              valueKey: 'code',
              labelKey: 'label',
            },
          },
          {
            name: 'threshold',
            label: '阈值（不填采用模型默认值）',
            type: 'number',
          },
          {
            name: 'enabled',
            label: '启用',
            type: 'switch',
            defaultValue: true,
          },
          {
            name: 'level',
            label: '级别',
            type: 'select',
            defaultValue: 'warn',
            options: [
              { value: 'info', label: '提示' },
              { value: 'warn', label: '警告' },
              { value: 'critical', label: '严重' },
            ],
          },
        ],
        toolbarActions: [{ label: '立即扫描', path: '/api/warnings/scan' }],
      }
    : {
        title: '预警中心',
        desc: '检查当前命中值、阈值与处理状态；重复扫描会更新同一事件，条件解除后自动关闭。',
        endpoint: '/api/warnings/events',
        perm: 'system:warning_event',
        readOnly: true,
        exportable: true,
        columns: [
          { key: 'title', label: '预警内容', width: 320 },
          { key: 'value', label: '当前值', kind: 'number' },
          { key: 'threshold', label: '阈值', kind: 'number' },
          { key: 'level', label: '级别' },
          { key: 'status', label: '状态' },
          { key: 'first_seen', label: '首次发现', kind: 'date' },
          { key: 'last_seen', label: '最近扫描', kind: 'date' },
        ],
        actions: [
          {
            label: '确认处理',
            path: '/api/warnings/events/:id/acknowledge',
            visible: (r) => r.status === 'open',
          },
        ],
      };
  return <BusinessPage key={String(rules)} spec={spec} />;
}
