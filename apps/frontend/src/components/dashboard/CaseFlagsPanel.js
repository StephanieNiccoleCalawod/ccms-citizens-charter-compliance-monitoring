'use client';

import Link from 'next/link';
import { FLAG_TEXT, holdMinutesText, scopedCaseFlags } from '../../lib/ui/case-flags.js';
import { formatDate } from '../../lib/ui/date-format.js';
import Card from '../ui/Card.js';
import DataTable from '../ui/DataTable.js';
import StatusBadge from '../ui/StatusBadge.js';

const nameOf = (id, map, fallback) => map?.[id] ?? fallback ?? '-';

/** Unusual timing flags under Unusual Delays: long holds and many cancelled or auto-closed transactions. Satisfaction stays in its own tab. */
export default function CaseFlagsPanel({ overview, names = {}, scope = { kind: 'campus', officeId: null } }) {
  const { holds, cancellations } = scopedCaseFlags(overview, scope);
  if (!holds.length && !cancellations.length) return null;
  const holdCols = [
    { key: 'tracking_no', header: 'Transaction', render: (r) => (r.can_open ? <Link href={`/transactions/${encodeURIComponent(r.transaction_id)}`} className="row-action px-0 tabular-nums">{r.tracking_no}</Link> : <span className="td-id">{r.tracking_no}</span>) },
    { key: 'service', header: 'Service', render: (r) => <span className="td-medium">{nameOf(r.service_id, names.services, r.service_code)}</span> },
    { key: 'held', header: 'On hold', align: 'right', render: (r) => <span className="td-num font-semibold">{holdMinutesText(r.held_minutes)}</span> },
  ];
  const cancelRows = cancellations.flatMap((o) => (o.days ?? []).map((d) => ({ ...d, office_id: o.office_id, usual_max: o.usual_max })));
  const cancelCols = [
    { key: 'office', header: 'Office', render: (r) => <span className="td-primary">{nameOf(r.office_id, names.offices)}</span> },
    { key: 'day', header: 'Day', className: 'tabular-nums', render: (r) => formatDate(r.day) },
    { key: 'n', header: 'Cancelled or auto-closed', align: 'right', render: (r) => <span className="td-num font-semibold">{r.cancelled}</span> },
    { key: 'usual', header: 'Usual at most', align: 'right', className: 'tabular-nums', render: (r) => r.usual_max },
  ];
  const block = (id, title, note, table) => (
    <section aria-labelledby={`flags-${id}`} data-testid={`flags-${id}`}>
      <div className="flex items-center gap-2"><h4 id={`flags-${id}`} className="title-card">{title}</h4><StatusBadge variant="warning">! Flag</StatusBadge></div>
      <p className="mt-0.5 text-xs text-[#55637A]">{note}</p>
      <div className="mt-2">{table}</div>
    </section>
  );
  return (
    <Card as="section" aria-label="Other cases to look at" padding="md" className="space-y-5 sm:p-6" data-testid="insights-case-flags">
      <h3 className="title-card text-[#202938]">Other cases to look at</h3>
      {holds.length ? block('holds', FLAG_TEXT.HOLD_LONG, 'Held for more than one working day in total.', <DataTable label={FLAG_TEXT.HOLD_LONG} columns={holdCols} data={holds} keyExtractor={(r) => r.transaction_id} minWidth="28rem" />) : null}
      {cancelRows.length ? block('cancelled', FLAG_TEXT.MANY_CANCELLED, 'Compared with the office’s own usual days. Checked only for offices with at least 20 working days of records.', <DataTable label={FLAG_TEXT.MANY_CANCELLED} columns={cancelCols} data={cancelRows} keyExtractor={(r) => `${r.office_id}|${r.day}`} minWidth="30rem" />) : null}
    </Card>
  );
}
