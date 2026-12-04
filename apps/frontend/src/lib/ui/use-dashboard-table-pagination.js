'use client';

import { useState } from 'react';

export const DASHBOARD_TABLE_PAGE_SIZE = 20;

export function dashboardPageRows(rows = [], page = 1, pageSize = DASHBOARD_TABLE_PAGE_SIZE) {
  const list = Array.isArray(rows) ? rows : [];
  const safePageSize = Math.max(1, Number(pageSize) || DASHBOARD_TABLE_PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(list.length / safePageSize));
  const currentPage = Math.min(Math.max(1, Number(page) || 1), pages);
  const start = (currentPage - 1) * safePageSize;
  return { rows: list.slice(start, start + safePageSize), page: currentPage, pageSize: safePageSize, total: list.length };
}

/**
 * Local pagination for analytics answers that arrive as one complete, already-filtered result set.
 * Keep it at the table boundary: counts, warning badges and KPI values continue to use every row,
 * while only the rendered rows are sliced. A new result set, filter or sort resets that one table.
 */
export function useDashboardTablePagination(rows = [], resetKey) {
  const list = Array.isArray(rows) ? rows : [];
  // A changed filtered/sorted result is treated as page one immediately. The next pager action stores the new
  // key alongside its selection, which avoids a reset effect (and an unnecessary second render) altogether.
  const [pageState, setPageState] = useState(() => ({ page: 1, pageSize: DASHBOARD_TABLE_PAGE_SIZE, resetKey }));
  const isReset = pageState.resetKey !== resetKey;
  const pageResult = dashboardPageRows(list, isReset ? 1 : pageState.page, pageState.pageSize);
  const currentPage = pageResult.page;
  const total = pageResult.total;
  const visibleRows = pageResult.rows;

  return {
    rows: visibleRows,
    page: currentPage,
    pageSize: pageState.pageSize,
    total,
    pagination: {
      page: currentPage,
      pageSize: pageState.pageSize,
      total,
      onPage: (nextPage) => setPageState((state) => ({ ...state, page: nextPage, resetKey })),
      onPageSizeChange: (nextSize) => {
        setPageState({ page: 1, pageSize: nextSize, resetKey });
      },
    },
  };
}
