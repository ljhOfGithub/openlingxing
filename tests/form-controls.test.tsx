import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FieldControl } from '../web/src/components/EntityForm.tsx';

describe('表单受控输入回归', () => {
  it('文本字段保留表单给定的值和标签关联', () => {
    const html = renderToStaticMarkup(
      createElement(FieldControl, {
        field: { name: 'name', label: '名称', type: 'text' },
        mode: 'create',
        id: 'controlled-name',
        value: '已填写名称',
        onChange: () => {},
      }),
    );
    expect(html).toContain('id="controlled-name"');
    expect(html).toContain('value="已填写名称"');
  });
  it('开关保留表单给定的选中状态', () => {
    const html = renderToStaticMarkup(
      createElement(FieldControl, {
        field: { name: 'enabled', label: '启用', type: 'switch' },
        mode: 'create',
        id: 'controlled-enabled',
        checked: true,
        onChange: () => {},
      }),
    );
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('id="controlled-enabled"');
  });
  it('远程选择器保留表单字段标识', () => {
    const client = new QueryClient();
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(FieldControl, {
          field: {
            name: 'store_id',
            label: '店铺',
            type: 'remoteSelect',
            remote: { endpoint: '/api/system/stores/options' },
          },
          mode: 'create',
          id: 'controlled-store',
          value: 1,
          onChange: () => {},
        }),
      ),
    );
    expect(html).toContain('id="controlled-store"');
    client.clear();
  });
});
