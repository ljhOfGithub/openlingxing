import type { ComponentType, LazyExoticComponent } from 'react';
import {
  AccountBookOutlined,
  AppstoreOutlined,
  BarChartOutlined,
  CarOutlined,
  CustomerServiceOutlined,
  DashboardOutlined,
  FundOutlined,
  HomeOutlined,
  InboxOutlined,
  RobotOutlined,
  SettingOutlined,
  ToolOutlined,
} from '@ant-design/icons';

export type GroupKey = 'home' | 'ops' | 'cs' | 'tools' | 'supply' | 'logistics' | 'ads' | 'finance' | 'stats' | 'bi' | 'ai' | 'platform' | 'system';

export interface GroupDef {
  key: GroupKey;
  label: string;
  icon: ComponentType;
  order: number;
  /** module prefix a user needs to see the group at all */
  perm?: string;
}

/** Top-level navigation order. `cs` and `tools` render inside the 运营 group in the sidebar (see menu.tsx). */
export const GROUPS: GroupDef[] = [
  { key: 'home', label: '首页', icon: HomeOutlined, order: 0, perm: 'home' },
  { key: 'ops', label: '运营', icon: FundOutlined, order: 10, perm: 'ops' },
  { key: 'cs', label: '客服', icon: CustomerServiceOutlined, order: 11, perm: 'cs' },
  { key: 'tools', label: '运营工具', icon: ToolOutlined, order: 12, perm: 'tools' },
  { key: 'supply', label: '供应链', icon: InboxOutlined, order: 20, perm: 'supply' },
  { key: 'logistics', label: '物流', icon: CarOutlined, order: 21, perm: 'logistics' },
  { key: 'finance', label: '财务', icon: AccountBookOutlined, order: 30, perm: 'finance' },
  { key: 'ads', label: '广告', icon: BarChartOutlined, order: 40, perm: 'ads' },
  { key: 'stats', label: '统计', icon: DashboardOutlined, order: 50, perm: 'stats' },
  { key: 'bi', label: 'BI', icon: AppstoreOutlined, order: 55, perm: 'bi' },
  { key: 'ai', label: 'AI', icon: RobotOutlined, order: 60, perm: 'ai' },
  { key: 'platform', label: '多平台', icon: AppstoreOutlined, order: 70, perm: 'platform' },
  { key: 'system', label: '系统', icon: SettingOutlined, order: 90, perm: 'system' },
];

export const GROUP_MAP = Object.fromEntries(GROUPS.map((g) => [g.key, g])) as Record<GroupKey, GroupDef>;

export interface RouteDef {
  /** full path, e.g. '/supply/purchase-orders' */
  path: string;
  name: string;
  group: GroupKey;
  icon?: ComponentType;
  /** permission code required to see the menu entry / open the page */
  perm?: string;
  order?: number;
  hideInMenu?: boolean;
  /** nested under another route path (still a flat route, only affects the menu tree) */
  parent?: string;
  component: ComponentType | LazyExoticComponent<ComponentType>;
}

export type PageProps = Record<string, never>;
