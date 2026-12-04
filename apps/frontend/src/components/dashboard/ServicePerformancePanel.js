'use client';

import { useMemo } from 'react';
import CalculationInfo from '../analytics/CalculationInfo.js';
import { buildServicePerformanceRows, minJudgedText, servicePerformanceColumnCalculation } from '../../lib/ui/service-performance.js';
import { useDashboardTablePagination } from '../../lib/ui/use-dashboard-table-pagination.js';
import Card from '../ui/Card.js';
import DataTable from '../ui/DataTable.js';
import StatusBadge from '../ui/StatusBadge.js';

/** A column header with its own "How is this calculated?" button, only when the answer actually carries a note
 * for it (Oversight generates one for Late and Early; On time and Average time have none yet - this never shows
 * a button that could only ever say "not available"). */
function RateHeader({ title, calculation, testId }) {
  if (!calculation) return title;
  return (
    <span className="inline-flex items-center gap-1">
      {title}
      <CalculationInfo calculation={calculation} subject={`the ${title.toLowerCase()} rate`} testId={testId} className="h-5 w-5" />
    </span>
  );
}

/** Keep observed figures visible, while the existing badge makes a low-volume assessment explicit. */
function RateCell({ row, value, note = null, testId }) {
  return (
    <div className="flex flex-col items-end gap-1">
      <span className="td-num">{value ?? '—'}</span>
      {note ? <span className="text-xs text-ink-muted" data-testid={testId}>{note}</span> : null}
      {row.tooFew ? <StatusBadge variant="neutral">Too few to judge</StatusBadge> : null}
    </div>
  );
}

/**
 * UAT-04: how each service performed, for the period and office the Dashboard's own Period/Office filters already
 * chose. One row per service of that scope (the dashboard's Service dropdown decides which row the person is
 * reading elsewhere on the page; this table itself always lists every service, so switching back to "All
 * services" needs no extra request). Columns: completed, on time, late, early (on time with a negative variance,
 * D2) and the average time. A service with too few judged transactions - the server's own threshold, never a
 * number guessed here - retains its observed data alongside "Too few to judge", so a real 0% cannot be
 * mistaken for missing data or a compliance assessment.
 */
export default function ServicePerformancePanel({ overview, names = {} }) {
  const rows = useMemo(() => buildServicePerformanceRows(overview, names), [overview, names]);
  const rowPager = useDashboardTablePagination(rows, rows);
  if (!overview) return null;
  const minJudged = minJudgedText(overview);
  const lateCalc = servicePerformanceColumnCalculation(overview, 'late_rate');
  const earlyCalc = servicePerformanceColumnCalculation(overview, 'early_rate');

  const columns = [
    { key: 'service', header: 'Service', render: (row) => <span className="td-primary">{row.service_name}</span> },
    { key: 'completed', header: 'Completed', align: 'right', render: (row) => <span className="td-num">{row.completed}</span> },
    { key: 'on_time', header: 'On time', align: 'right', render: (row) => <RateCell row={row} value={row.onTimeRate} /> },
    { key: 'late', header: <RateHeader title="Late" calculation={lateCalc} testId="service-performance-late-calc" />, align: 'right', render: (row) => <RateCell row={row} value={row.lateRate} /> },
    { key: 'early', header: <RateHeader title="Early" calculation={earlyCalc} testId="service-performance-early-calc" />, align: 'right', render: (row) => <RateCell row={row} value={row.earlyRate} /> },
    { key: 'average', header: 'Average time', align: 'right', render: (row) => <RateCell row={row} value={row.averageTime} note={row.averageBasis} testId="service-performance-average-basis" /> },
  ];

  return (
    <Card
      as="section"
      aria-label="Per-service performance"
      padding="md"
      className="space-y-3 sm:p-6"
      data-testid="service-performance-panel"
    >
      <h3 className="title-card">Service performance</h3>
      <p className="text-sm text-ink-muted">
        Completed, on-time, late and early-finished transactions, and the average processing time, for each service of this office and period. Average time is working time, averaged over the measured completions shown under it. Services with fewer than {minJudged} judged transactions are shown but not judged.
      </p>
      <DataTable
        label="Per-service performance"
        columns={columns}
        data={rowPager.rows}
        keyExtractor={(row) => row.service_id}
        pagination={rowPager.pagination}
        minWidth="44rem"
        emptyVariant="neutral"
        emptyMessage="No completed transactions during this period."
      />
    </Card>
  );
}
