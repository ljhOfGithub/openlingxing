export interface AdDashboardReport {
  items: Array<Record<string, any>>;
  total: number;
  summary: {
    spend: number;
    sales: number;
    impressions: number;
    clicks: number;
    acos: number;
  };
}

/** 日度报表仍走分页接口，仪表盘必须取完全部店铺的日期，不能截断首屏。 */
export async function loadDashboardReport(
  fetchPage: (page: number) => Promise<AdDashboardReport>,
): Promise<AdDashboardReport> {
  const first = await fetchPage(1);
  const items = [...first.items];
  for (let page = 2; items.length < first.total; page++) {
    const next = await fetchPage(page);
    if (!next.items.length)
      throw new Error('广告报表分页数据不完整，请刷新重试');
    items.push(...next.items);
  }
  return { ...first, items };
}
