'use client';

import { useEffect, useState } from 'react';
import { getRatingSummary } from '../../lib/api/ratings.js';
import { averageText, ratingsForService, ratingsLineParts } from '../../lib/ui/ratings.js';
import CalculationInfo from '../analytics/CalculationInfo.js';
import EmptyState from '../ui/EmptyState.js';
import TableShell, { Table, Th } from '../ui/TableShell.js';

// CC057 / CC029 AC4: citizen ratings for the report's own office, service and period, apart from the compliance figures
// (never part of them). On screen: a table per service. `compact` (the printed report): one text line under the figures.
export default function RatingsSection({ officeId, serviceId = null, from, to, compact = false, snapshot }) {
  const [liveState, setState] = useState({ loading: true, data: null, failed: false });
  const state = snapshot === undefined ? liveState : { loading: false, data: snapshot, failed: snapshot === null };
  useEffect(() => {
    if (snapshot !== undefined) return;
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show "loading" while the ratings for the new office or period are read
    setState({ loading: true, data: null, failed: false });
    getRatingSummary({ officeId, from, to }).then((data) => live && setState({ loading: false, data, failed: false })).catch(() => live && setState({ loading: false, data: null, failed: true }));
    return () => { live = false; };
  }, [officeId, from, to, snapshot]);
  // A report narrowed to one service shows that service's ratings only, with the total recomputed from it.
  const data = ratingsForService(state.data, serviceId);

  if (compact) {
    const { lead, score, rest } = ratingsLineParts({ data, loading: state.loading, failed: state.failed });
    return (
      <p className="text-left text-sm" data-testid="report-ratings-line">
        {lead}
        {score ? <strong className="text-base font-bold" aria-label={`Average rating ${score}`} data-testid="report-ratings-score">{score}</strong> : null}
        {rest}
      </p>
    );
  }
  return (
    <section className="mt-4" aria-label="Service ratings" data-testid="report-ratings">
      <div className="flex items-center gap-2">
        <h3 className="font-bold text-maroon-950">Service ratings</h3>
        {data ? <CalculationInfo calculation={data.calculations?.ratings ?? null} subject="the service ratings" testId="ratings-calc" /> : null}
      </div>
      <p className="text-xs text-slate-500">From citizens who used their one-time rating code (1 to 5 stars). Shown apart from compliance; they do not change any compliance figure.</p>
      {state.loading ? <p className="mt-2 text-sm text-slate-600">Loading…</p> : null}
      {state.failed ? <p className="mt-2 text-sm text-slate-600">Ratings are not available right now.</p> : null}
      {data && data.items.length === 0 ? (
        <EmptyState
          role="status"
          surface="subtle"
          size="compact"
          icon="chart"
          title="No Ratings for This Period"
          className="mt-2 print:border-0 print:bg-transparent print:py-2"
        >
          No citizen ratings were submitted during this report period.
        </EmptyState>
      ) : null}
      {data && data.items.length > 0 ? (
        <TableShell>
          <Table label="Service ratings" minWidth="28rem" head={<tr><Th>Service</Th><Th align="right">Ratings</Th><Th align="right">Average</Th></tr>}>
            {data.items.map((i) => (
              <tr key={i.service_id} className="tr-row"><td className="td td-primary">{i.service_name}</td><td className="td text-right tabular-nums">{i.count}</td><td className="td text-right tabular-nums">{averageText(i.average)}</td></tr>
            ))}
            <tr className="tr-summary font-bold"><td className="td">All services</td><td className="td text-right tabular-nums">{data.total_count}</td><td className="td text-right tabular-nums">{averageText(data.average)}</td></tr>
          </Table>
        </TableShell>
      ) : null}
    </section>
  );
}
