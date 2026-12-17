'use client';

import { useMemo } from 'react';
import { NOT_ENOUGH_RATINGS, SATISFACTION_NOTE, rateText, satisfactionRows, starsText } from '../../lib/ui/case-flags.js';
import { useDashboardTablePagination } from '../../lib/ui/use-dashboard-table-pagination.js';
import Card from '../ui/Card.js';
import DataTable from '../ui/DataTable.js';

/** Client Satisfaction: stars and number of ratings per service and office, and how many clients answered. Never mixed with timeliness. */
// paginate=false (REV-01 visual report): every row at once, so the printed report never stops at the first table page.
export default function ClientSatisfactionPanel({ ratings = [], loading = false, names = {}, scope = { kind: 'campus', officeId: null }, periodLabel = '', paginate = true }) {
  const rows = useMemo(() => satisfactionRows(ratings, scope), [ratings, scope]);
  const ratingsPager = useDashboardTablePagination(rows, rows);
  const cols = [
    { key: 'service', header: 'Service', render: (r) => <span className="td-primary">{r.service_name}</span> },
    { key: 'office', header: 'Office', render: (r) => names.offices?.[r.office_id] ?? '-' },
    {
      key: 'stars',
      header: 'Average rating',
      align: 'right',
      className: 'tabular-nums',
      render: (r) => (r.enough
        ? (
          <span className="inline-flex items-center justify-end gap-1.5">
            <span className="font-semibold">{starsText(r.average)}</span>
            {r.low ? (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-0.5 font-sans text-xs font-medium text-[#55637A]"
                data-testid="satisfaction-low-pill"
              >
                <span aria-hidden="true">☆</span>
                Low rating
              </span>
            ) : null}
          </span>
        )
        : <span className="td-muted">{NOT_ENOUGH_RATINGS}</span>),
    },
    { key: 'count', header: 'Ratings', align: 'right', className: 'tabular-nums', render: (r) => r.count },
    { key: 'rate', header: 'Clients who rated', align: 'right', className: 'tabular-nums', render: (r) => rateText(r.response_rate) },
  ];
  return (
    <Card as="section" aria-label="Client satisfaction" padding="md" className="space-y-3 sm:p-6" data-testid="insights-satisfaction">
      <div>
        <h3 className="title-card text-[#202938]">Client Satisfaction</h3>
        <p className="mt-1 text-sm text-[#55637A]">{SATISFACTION_NOTE}{periodLabel ? ` ${periodLabel}.` : ''}</p>
        <p className="mt-1 text-xs text-[#55637A]">An average is shown only after 10 ratings. &ldquo;Clients who rated&rdquo; is the share of rating codes that clients used.</p>
      </div>
      <DataTable
        label="Client satisfaction by service"
        columns={cols}
        data={paginate ? ratingsPager.rows : rows}
        keyExtractor={(r) => r.service_id}
        loading={loading}
        pagination={paginate ? ratingsPager.pagination : undefined}
        loadingMessage="Loading ratings…"
        emptyIcon="chart"
        emptyTitle="No Ratings for This Period"
        emptyMessage="No citizen ratings were recorded during the selected reporting period."
        minWidth="40rem"
      />
    </Card>
  );
}
