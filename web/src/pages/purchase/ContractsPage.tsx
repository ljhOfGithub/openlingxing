import { Modal, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useState } from 'react';
import { ResourcePage } from '../../components/ResourcePage.tsx';
import { DateOnly } from '../../components/format.tsx';
import { useOptions } from '../../api/hooks.ts';

interface ContractRow {
  id: number;
  supplier_id: number;
  supplier_name: string;
  name: string;
  body: string;
  effective_from: string | null;
  effective_to: string | null;
  status: string;
  notes: string | null;
}

export default function ContractsPage() {
  const suppliers = useOptions<{ id: number; name: string }>('/api/purchase/suppliers/options');
  const [viewing, setViewing] = useState<ContractRow | null>(null);
  const columns: ColumnType<ContractRow>[] = [
    { title: '合同名称', dataIndex: 'name', width: 240, render: (v: string, r: ContractRow) => <a onClick={() => setViewing(r)}>{v}</a> },
    { title: '供应商', dataIndex: 'supplier_name', width: 240 },
    { title: '生效日期', dataIndex: 'effective_from', width: 120, render: (v: string | null) => <DateOnly value={v} /> },
    { title: '失效日期', dataIndex: 'effective_to', width: 120, render: (v: string | null) => <DateOnly value={v} /> },
    { title: '状态', dataIndex: 'status', width: 90, render: (v: string) => (v === 'active' ? <Tag color="green">生效中</Tag> : v === 'expired' ? <Tag>已过期</Tag> : <Tag>草稿</Tag>) },
    { title: '备注', dataIndex: 'notes', ellipsis: true },
  ];
  return (
    <>
      <ResourcePage<ContractRow>
        title="合同模板"
        desc="供应商采购合同 / 质量协议模板，{{supplier}} 等占位符在生成时自动替换"
        endpoint="/api/purchase/contracts"
        perm="supply:contract:read"
        writePerm="supply:contract:write"
        columns={columns}
        defaultSort="-id"
        disableExport
        searchFields={[{ name: 'supplier_id', label: '供应商', type: 'remoteSelect', remote: { endpoint: '/api/purchase/suppliers/options' } }, { name: 'keyword', label: '名称', type: 'text' }]}
        formFields={[
          { name: 'supplier_id', label: '供应商', type: 'remoteSelect', remote: { endpoint: '/api/purchase/suppliers/options' }, required: true, span: 12 },
          { name: 'name', label: '合同名称', type: 'text', required: true, span: 12 },
          { name: 'effective_from', label: '生效日期', type: 'date', span: 12 },
          { name: 'effective_to', label: '失效日期', type: 'date', span: 12 },
          { name: 'status', label: '状态', type: 'select', options: [{ value: 'draft', label: '草稿' }, { value: 'active', label: '生效中' }, { value: 'expired', label: '已过期' }], defaultValue: 'active', span: 12 },
          { name: 'body', label: '合同正文', type: 'textarea', required: true, span: 24 },
          { name: 'notes', label: '备注', type: 'textarea', span: 24 },
        ]}
        rowActions={(row, ctx) => [{ label: '查看', onClick: () => setViewing(row) }, { label: '编辑', onClick: () => ctx.openEdit(row) }]}
        hideDefaultActions
      />
      <Modal open={!!viewing} onCancel={() => setViewing(null)} footer={null} title={viewing?.name} width={720}>
        <div className="muted" style={{ marginBottom: 8 }}>{viewing?.supplier_name} · {viewing?.effective_from} ~ {viewing?.effective_to}</div>
        <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', background: '#f8fafc', padding: 16, borderRadius: 8, lineHeight: 1.8 }}>{viewing?.body}</pre>
      </Modal>
    </>
  );
}
