import { Select, Tooltip } from 'antd';
import { ShopOutlined } from '@ant-design/icons';
import { useUiStore } from '../stores/auth.ts';

interface StoreOption {
  id: number;
  name: string;
  marketplace?: string;
  platform?: string;
}

/** Global store filter – applied to every list request (see `injectQuery` in stores/auth.ts). */
export function StoreSelect({ options, allowClear = true, width = 220 }: { options: StoreOption[]; allowClear?: boolean; width?: number }) {
  const storeId = useUiStore((s) => s.storeId);
  const setStoreId = useUiStore((s) => s.setStoreId);
  return (
    <Select
      value={storeId ?? undefined}
      onChange={(v) => setStoreId(v ?? null)}
      allowClear={allowClear}
      placeholder="全部店铺"
      style={{ width }}
      showSearch
      optionFilterProp="label"
      popupMatchSelectWidth={false}
      suffixIcon={<ShopOutlined style={{ color: '#94a3b8' }} />}
      options={options.map((o) => ({ value: o.id, label: `${o.name}${o.marketplace ? ` (${o.marketplace})` : ''}` }))}
      notFoundContent={<Tooltip title="还没有店铺，去「多平台 → 平台与店铺」添加">暂无店铺</Tooltip>}
    />
  );
}
