'use client';

import { useEffect, useState } from 'react';
import { getRatingSummary } from '../../lib/api/ratings.js';
import { averageText } from '../../lib/ui/ratings.js';
import CalculationInfo from '../analytics/CalculationInfo.js';
import EmptyState from '../ui/EmptyState.js';
import TableShell, { Table, Th } from '../ui/TableShell.js';

// CC057 / CC029 AC4: citizen ratings for the report's office and period, apart from the compliance figures (never part of them).
export default function RatingsSection({ officeId, from, to }) {
  const [state, setState] = useState({ loading: true, data: null, failed: false });
  useEffect(() => {
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show "loading" while the ratings for the new office or period are read
    setState({ loading: true, data: null, failed: false });
    getRatingSummary({ officeId, from, to }).then((data) => live && setState({ loading: false, data, failed: false })).catch(() => live && setState({ loading: false, data: null, failed: true }));
    return () => { live = false; };
  }, [officeId, from, to]);
  return (
    <section className="mt-4" aria-label="Service ratings" data-testid="report-ratings">
      <div className="flex items-center gap-2">
        <h3 className="font-bold text-maroon-950">Service ratings</h3>
        {state.data ? <CalculationInfo calculation={state.data.calculations?.ratings ?? null} subject="the service ratings" testId="ratings-calc" /> : null}
      </div>
      <p className="text-xs text-slate-500">From citizens who used their one-time rating code (1 to 5 stars). Shown apart from compliance; they do not change any compliance figure.</p>
      {state.loading ? <p className="mt-2 text-sm text-slate-600">Loading…</p> : null}
      {state.failed ? <p className="mt-2 text-sm text-slate-600">Ratings are not available right now.</p> : null}
      {state.data && state.data.items.length === 0 ? (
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
      {state.data && state.data.items.length > 0 ? (
        <TableShell>
          <Table label="Service ratings" minWidth="28rem" head={<tr><Th>Service</Th><Th align="right">Ratings</Th><Th align="right">Average</Th></tr>}>
            {state.data.items.map((i) => (
              <tr key={i.service_id} className="tr-row"><td className="td td-primary">{i.service_name}</td><td className="td text-right tabular-nums">{i.count}</td><td className="td text-right tabular-nums">{averageText(i.average)}</td></tr>
            ))}
            <tr className="tr-summary font-bold"><td className="td">All services</td><td className="td text-right tabular-nums">{state.data.total_count}</td><td className="td text-right tabular-nums">{averageText(state.data.average)}</td></tr>
          </Table>
        </TableShell>
      ) : null}
    </section>
  );
}
