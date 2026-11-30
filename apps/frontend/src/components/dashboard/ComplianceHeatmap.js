'use client';

import { heatBand } from '../../lib/ui/analytics.js';
import ChartCard from '../charts/ChartCard.js';
import Heatmap, { HeatLegend } from '../charts/Heatmap.js';

const BAR_CLASS = Object.freeze({
  delayed: 'bg-red-600',
  attention: 'bg-amber-500',
  on_target: 'bg-emerald-600',
});

const STATUS_WORD = Object.freeze({
  delayed: 'Delayed',
  attention: 'Needs attention',
  on_target: 'On target',
});

function OfficeComparisonBars({ periodLabel, rows }) {
  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) => {
    if (a.value === null && b.value === null) return a.officeName.localeCompare(b.officeName);
    if (a.value === null) return 1;
    if (b.value === null) return -1;
    return a.value - b.value || a.officeName.localeCompare(b.officeName);
  });

  return (
    <div className="mb-6 space-y-2.5" data-testid="office-compliance-bars">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#55637A]">
        <span className="font-semibold text-[#202938]">Latest month ({periodLabel}) — lowest on-time rate first</span>
        <span>Target line: 95%</span>
      </div>
      <ul className="space-y-2">
        {sorted.map((item) => {
          const band = heatBand(item.value);
          const pct = item.value === null ? 0 : Math.max(0, Math.min(100, item.value));
          return (
            <li key={item.officeId || item.officeName} className="flex flex-col gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 sm:flex-row sm:items-center sm:gap-3">
              <span className="min-w-0 truncate text-xs font-semibold text-[#202938] sm:w-56 sm:shrink-0">{item.officeName}</span>
              <div className="relative h-3 flex-1 overflow-hidden rounded-full bg-[#E2E8F0]">
                {band ? (
                  <div className={`h-full rounded-full ${BAR_CLASS[band.key]}`} style={{ width: `${Math.max(4, pct)}%` }} />
                ) : null}
                <div aria-hidden="true" className="absolute inset-y-0 left-[95%] w-0.5 bg-slate-800/70" title="95% Charter target" />
              </div>
              <span className="shrink-0 font-sans text-xs font-semibold tabular-nums sm:w-40 sm:text-right" style={band ? { color: band.fg } : { color: '#55637A' }}>
                {band ? `${band.mark} ${item.value}% · ${STATUS_WORD[band.key]}` : 'No finished transactions'}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Section 5, full width: compliance by office (sorted bars + monthly table), with the colour legend. */
export default function ComplianceHeatmap({ heatmap, scope }) {
  const empty = heatmap.rows.length === 0 || heatmap.periods.length === 0;
  const latestPeriod = !empty ? heatmap.periods.at(-1) : null;
  const barRows = latestPeriod
    ? heatmap.rows.map((r) => ({
      officeId: r.officeId,
      officeName: r.officeName,
      value: r.cells.find((c) => c.period === latestPeriod.key)?.value ?? null,
    }))
    : [];

  return (
    <ChartCard
      id="heatmap"
      title="On-time rate by office"
      calculation={heatmap.calculation ?? null}
      calculationSubject="on-time rate by office"
      description={scope.kind === 'office' ? 'Your office, by month.' : 'Offices below the 95% target appear first, followed by monthly details.'}
      empty={empty}
      emptyIcon="chart"
      emptyTitle="No Office Performance Data Yet"
      emptyMessage="No office data to show yet."
    >
      <div className="mb-3"><HeatLegend /></div>
      {scope.kind === 'campus' && latestPeriod ? <OfficeComparisonBars periodLabel={latestPeriod.label} rows={barRows} /> : null}
      <Heatmap periods={heatmap.periods} rows={heatmap.rows} caption="On-time rate by office and month" />
    </ChartCard>
  );
}
