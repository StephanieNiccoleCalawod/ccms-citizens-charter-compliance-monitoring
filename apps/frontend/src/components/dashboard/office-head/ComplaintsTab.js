'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { listComplaintsForStaff } from '../../../lib/api/complaint-handling.js';
import { STATUS_LABEL } from '../../../lib/ui/complaint-handling.js';
import { COMPLAINT_SCOPE_NOTE } from '../../../lib/ui/people-report.js';
import DataTable from '../../ui/DataTable.js';
import DateTimeCell from '../../ui/DateTimeCell.js';
import StatCard, { KpiValueSkeleton } from '../../ui/StatCard.js';
import StatusBadge from '../../ui/StatusBadge.js';

const LOG_PAGE_SIZE = 20;

/** Whole minutes since due_at, for an overdue complaint's status pill ("Overdue (17d 2h 30m)"). null when not computable. */
function overdueMinutes(row) {
  if (!row?.overdue || !row.due_at) return null;
  const ms = Date.now() - new Date(row.due_at).getTime();
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 60_000) : null;
}

/** Days, hours and minutes, leaving out the parts that are zero: "17d 2h 30m", "5h", "45m". */
function overdueLabel(totalMinutes) {
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts = [days && `${days}d`, hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean);
  return parts.length ? parts.join(' ') : '0m';
}

function StatusCell({ row }) {
  const minutes = overdueMinutes(row);
  if (minutes !== null) return <StatusBadge variant="overdue">Overdue ({overdueLabel(minutes)})</StatusBadge>;
  if (row.status === 'ACKNOWLEDGED') return <StatusBadge variant="acknowledged">{STATUS_LABEL.ACKNOWLEDGED}</StatusBadge>;
  if (row.status === 'RESOLVED') return <StatusBadge variant="resolved">{STATUS_LABEL.RESOLVED}</StatusBadge>;
  return <StatusBadge variant="received">{STATUS_LABEL[row.status] ?? row.status}</StatusBadge>;
}

/** Tab 5: the same complaint counts Office Home has always shown (getComplaintSummary), plus a real recent-complaints log. */
export default function ComplaintsTab({ complaintsState }) {
  const { loading, data, error } = complaintsState;
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState(LOG_PAGE_SIZE);
  const [log, setLog] = useState({ loading: true, items: [], total: 0, error: '' });

  useEffect(() => {
    if (data?.restricted) return undefined;
    let active = true;
    listComplaintsForStaff({ page: logPage, pageSize: logPageSize })
      .then((result) => {
        if (active) setLog({
          loading: false,
          items: result?.items ?? [],
          total: Number.isFinite(Number(result?.total)) ? Number(result.total) : 0,
          error: '',
        });
      })
      .catch((failure) => { if (active) setLog({ loading: false, items: [], total: 0, error: failure?.message || 'The complaints log could not be loaded.' }); });
    return () => { active = false; };
  }, [data?.restricted, logPage, logPageSize]);

  if (error) return <p className="text-sm text-slate-600" data-testid="office-head-complaints">{error}</p>;
  if (data?.restricted) {
    return (
      <p className="text-sm text-slate-600" data-testid="office-head-complaints">
        Complaints summary is hidden under current staff permissions.
      </p>
    );
  }

  return (
    <div className="space-y-4" data-testid="office-head-complaints">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Open Complaints"
          value={loading && !data ? <KpiValueSkeleton /> : (data?.open ?? 0)}
          note={data ? `${data.received} received · ${data.acknowledged} acknowledged` : ''}
          className="h-full justify-between p-5"
        />
        <StatCard
          label="Overdue Response"
          value={loading && !data ? <KpiValueSkeleton /> : (data?.overdue ?? 0)}
          tone={data?.overdue ? 'danger' : 'default'}
          note="Past ARTA’s initial-response limit"
          className="h-full justify-between p-5"
        />
        <StatCard
          label="Acknowledged"
          value={loading && !data ? <KpiValueSkeleton /> : (data?.acknowledged ?? 0)}
          note="Under investigation"
          className="h-full justify-between p-5"
        />
        <StatCard
          label="Resolved (Period)"
          value={loading && !data ? <KpiValueSkeleton /> : (data?.resolved ?? 0)}
          note="Closed in the selected period"
          className="h-full justify-between p-5"
        />
      </div>
      <p className="text-xs text-ink-muted" data-testid="complaint-scope-note">{COMPLAINT_SCOPE_NOTE}</p>

      <section className="card space-y-4 p-5 sm:p-6" aria-labelledby="office-head-complaints-log-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="office-head-complaints-log-heading" className="title-card">Office Client Complaints &amp; Feedback Log</h2>
            <p className="mt-1 text-xs text-ink-muted sm:text-sm">ARTA-mandated 72-hour initial resolution tracking for your office.</p>
          </div>
          <Link href="/complaints" className="text-xs font-semibold text-pup-maroon hover:underline">
            View all complaints &rarr;
          </Link>
        </div>

        <DataTable
          label="Office citizen complaints and feedback log"
          columns={[
            { key: 'id', header: 'Complaint ID', render: (row) => <span className="td-id block whitespace-normal! break-words">{row.reference}</span> },
            { key: 'category', header: 'Category', render: (row) => <span className="td-medium">{row.category_label ?? '-'}</span> },
            {
              key: 'summary',
              header: 'Summary / Related Tracking #',
              render: (row) => (
                <div className="max-w-xs whitespace-normal">
                  <span className="block truncate" title={row.description || ''}>{row.description || '-'}</span>
                  {row.tracking_no ? <span className="td-secondary tabular-nums">Tracking: {row.tracking_no}</span> : null}
                </div>
              ),
            },
            { key: 'filed', header: 'Filed', render: (row) => <DateTimeCell value={row.created_at} /> },
            { key: 'status', header: 'Status', render: (row) => <StatusCell row={row} /> },
            {
              key: 'action',
              header: 'Action',
              align: 'right',
              render: (row) => {
                const actionable = row.status !== 'RESOLVED' && overdueMinutes(row) !== null;
                return (
                  <Link href={`/complaints?open=${encodeURIComponent(row.complaint_id)}`} className="row-action">
                    {actionable ? 'Respond' : 'Open'} &rarr;
                  </Link>
                );
              },
            },
          ]}
          data={log.items}
          keyExtractor={(row) => row.complaint_id}
          loading={log.loading}
          loadingMessage="Loading complaints…"
          error={log.error}
          emptyIcon="inbox"
          emptyTitle="No Complaints Yet"
          emptyMessage="No citizen complaints have been recorded for your office."
          pagination={{
            page: logPage,
            pageSize: logPageSize,
            total: log.total,
            onPage: setLogPage,
            onPageSizeChange: (size) => { setLogPageSize(size); setLogPage(1); },
          }}
          minWidth="48rem"
        />
        <p className="border-t border-line pt-3 text-xs text-ink-muted">Due times follow ARTA&rsquo;s mandated response window.</p>
      </section>
    </div>
  );
}
