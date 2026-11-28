import { theme, type ThemeConfig } from 'antd';

export const BRAND = '#2563eb';
export const SIDER_BG = '#0f172a';

export function buildTheme(mode: 'light' | 'dark', density: 'compact' | 'comfortable'): ThemeConfig {
  const dark = mode === 'dark';
  return {
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: BRAND,
      colorInfo: BRAND,
      colorLink: BRAND,
      borderRadius: 6,
      fontSize: 13,
      fontSizeSM: 12,
      ...(density === 'compact' ? { controlHeightSM: 26, paddingSM: 8 } : {}),
      colorBgLayout: dark ? '#0b0e14' : '#f3f5f9',
      colorBgContainer: dark ? '#141821' : '#ffffff',
      colorTextHeading: dark ? '#e5e7eb' : '#0f172a',
      colorBorderSecondary: dark ? '#262c38' : '#eef1f6',
    },
    components: {
      Layout: {
        siderBg: dark ? '#0b0e14' : SIDER_BG,
        headerBg: dark ? '#141821' : '#ffffff',
        headerHeight: 52,
        headerPadding: '0 16px',
        bodyBg: dark ? '#0b0e14' : '#f3f5f9',
      },
      Menu: {
        darkItemBg: 'transparent',
        darkSubMenuItemBg: 'transparent',
        darkItemColor: 'rgba(226,232,240,0.78)',
        darkItemHoverColor: '#ffffff',
        darkItemSelectedColor: '#ffffff',
        darkItemSelectedBg: BRAND,
        darkItemHoverBg: 'rgba(255,255,255,0.08)',
        itemBorderRadius: 6,
        itemMarginInline: 8,
        itemHeight: 36,
        iconSize: 15,
      },
      Table: {
        headerBg: dark ? '#181d27' : '#f7f9fc',
        headerColor: dark ? '#cbd5e1' : '#475569',
        headerSplitColor: 'transparent',
        cellPaddingBlock: density === 'compact' ? 7 : 12,
        cellPaddingInline: density === 'compact' ? 10 : 14,
        cellPaddingBlockSM: density === 'compact' ? 4 : 8,
        cellPaddingInlineSM: density === 'compact' ? 8 : 12,
        rowHoverBg: dark ? '#1a2030' : '#f0f6ff',
        borderColor: dark ? '#262c38' : '#eef1f6',
      },
      Card: { headerFontSize: 14, paddingLG: 16 },
      Tabs: { horizontalItemPadding: '8px 12px', titleFontSize: 13 },
      Modal: { titleFontSize: 15 },
      Drawer: { paddingLG: 16 },
      Descriptions: { labelBg: dark ? '#181d27' : '#f7f9fc' },
      Statistic: { contentFontSize: 22, titleFontSize: 12 },
    },
  };
}

/** Shared ECharts option fragments that follow the antd theme. */
export function chartTheme(dark: boolean) {
  const text = dark ? '#cbd5e1' : '#475569';
  const line = dark ? '#262c38' : '#eef1f6';
  const palette = ['#2563eb', '#f97316', '#10b981', '#8b5cf6', '#06b6d4', '#ef4444', '#eab308', '#ec4899', '#6366f1', '#14b8a6'];
  return { text, line, palette, tooltipBg: dark ? '#141821' : '#fff' };
}
