import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { Empty, Segmented } from 'antd';
import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';
import { useUiStore } from '../stores/auth.ts';
import { chartTheme } from '../theme.ts';

export type { EChartsOption };

export function useChartTheme() {
  const dark = useUiStore((s) => s.theme) === 'dark';
  return useMemo(() => chartTheme(dark), [dark]);
}

/** Antd-styled ECharts card with defaults for tooltips, legend and grid. */
export function ChartCard({ title, extra, option, height = 300, loading, empty, style, segmented, onSegmentChange, children }: { title?: ReactNode; extra?: ReactNode; /** when omitted the card renders only `children` (a titled panel) */
  option?: EChartsOption; height?: number; loading?: boolean; empty?: boolean; style?: CSSProperties; segmented?: { value: string; options: string[] }; onSegmentChange?: (v: string) => void; children?: ReactNode }) {
  const t = useChartTheme();
  const themed: EChartsOption | undefined = useMemo(
    () => ({
      color: t.palette,
      textStyle: { fontFamily: 'inherit', color: t.text },
      tooltip: { trigger: 'axis', backgroundColor: t.tooltipBg, borderColor: t.line, textStyle: { color: t.text, fontSize: 12 }, axisPointer: { type: 'shadow' } },
      legend: { top: 0, textStyle: { color: t.text, fontSize: 12 }, icon: 'roundRect', itemWidth: 10, itemHeight: 10 },
      grid: { left: 8, right: 12, top: 36, bottom: 8, containLabel: true },
      ...option,
    } as EChartsOption),
    [option, t],
  );
  return (
    <div className="chart-card" style={style}>
      {(title || extra || segmented) && (
        <div className="head">
          <div className="title">{title}</div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            {extra}
            {segmented && <Segmented size="small" value={segmented.value} options={segmented.options} onChange={(v) => onSegmentChange?.(String(v))} />}
          </div>
        </div>
      )}
      {option && (
        <div className="body">
          {empty ? <Empty description="暂无数据" style={{ padding: height / 4 }} /> : <ReactECharts option={themed} style={{ height }} notMerge lazyUpdate showLoading={!!loading} />}
        </div>
      )}
      {children}
    </div>
  );
}
