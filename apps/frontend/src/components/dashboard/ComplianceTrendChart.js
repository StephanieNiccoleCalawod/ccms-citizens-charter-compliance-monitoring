'use client';

import ChartCard, { LegendItem } from '../charts/ChartCard.js';
import TrendChart, { SERIES_COLORS } from '../charts/TrendChart.js';

const CHARTER_BENCHMARK = 95;
const fmt = (v) => (v === null || v === undefined ? '-' : `${v}%`);

function ChangeBadge({ change }) {
  if (change === null || change === undefined) return null;
  const num = Number(change);
  if (!Number.isFinite(num)) return null;
  if (num < 0) {
    return (
      <span data-testid="trend-delta-badge" className="font-mono text-xs font-bold text-pup-maroon">
        &darr; {Math.abs(num)} vs prior
      </span>
    );
  }
  if (num > 0) {
    return (
      <span data-testid="trend-delta-badge" className="font-mono text-xs font-bold text-emerald-700">
        &uarr; {num} vs prior
      </span>
    );
  }
  return (
    <span data-testid="trend-delta-badge" className="font-mono text-xs font-bold text-[#64748B]">
      No change vs prior
    </span>
  );
}

/** One of the three stat tiles above the chart: Period Compliance, PUP Charter Target, On-Time Completed. */
function Tile({ label, value, valueClassName = 'text-[#202938]', children }) {
  return (
    <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
      <p className="font-sans text-[10px] font-bold uppercase tracking-wider text-[#64748B]">{label}</p>
      <p className={`mt-1 font-mono text-xl font-bold tabular-nums ${valueClassName}`}>{value}</p>
      {children ? <div className="mt-0.5">{children}</div> : null}
    </div>
  );
}

/** Section 3, left: monthly compliance line chart against the 95% Citizen's Charter benchmark. */
export default function ComplianceTrendChart({ pulse }) {
  const trend = pulse?.trend ?? [];
  const pointsWithData = trend.filter((p) => p.value !== null);
  const empty = pointsWithData.length === 0;
  const shortHistory = pointsWithData.length > 0 && pointsWithData.length < 3;
  const missingPeriods = trend.filter((p) => p.value === null);

  const baselineNote = missingPeriods.length === 1
    ? `${missingPeriods[0].label} has no completed transactions on record`
    : missingPeriods.length > 1
      ? `${missingPeriods.map((p) => p.label).join(', ')} have no completed transactions on record`
      : `All ${trend.length} months have completed transactions on record`;

  const completedTotal = pulse.results ?? null;
  const exactOnTime = pulse.onTimeCount ?? null;
  const onTimeCompleted = exactOnTime !== null
    ? exactOnTime
    : (completedTotal !== null && pulse.current !== null ? Math.round(completedTotal * (pulse.current / 100)) : null);

  return (
    <ChartCard
      id="pulse"
      title="On-time rate by month"
      calculation={pulse.calculation ?? null}
      calculationSubject="the compliance trend"
      description={`Completed within official Citizen's Charter time limits, tracked against the ${CHARTER_BENCHMARK}% target.`}
      legend={!shortHistory ? (
        <>
          <LegendItem color={SERIES_COLORS.actual} label="Monthly on-time rate" />
          <LegendItem color={SERIES_COLORS.benchmark} label="95% Charter Target" dashed />
        </>
      ) : null}
      empty={empty}
      emptyIcon="chart"
      emptyTitle="No Compliance History Yet"
      emptyMessage="There is no compliance history to show yet."
      table={{
        caption: 'Compliance by month',
        columns: [
          { key: 'label', label: 'Month' },
          { key: 'value', label: 'On-time rate', align: 'right' },
        ],
        rows: trend.map((p) => ({ label: p.label, value: fmt(p.value) })),
      }}
      footer={(
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span data-testid="trend-baseline-note">{baselineNote}</span>
          <a
            href="#charter"
            data-testid="compare-by-office-link"
            className="font-semibold text-pup-maroon hover:underline"
          >
            View Service Charter Breakdown &rarr;
          </a>
        </div>
      )}
    >
      {!empty ? (
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <Tile label="Period On-Time Rate" value={fmt(pulse.current)}>
            <ChangeBadge change={pulse.change} />
          </Tile>
          <Tile label="Charter target" value={`${CHARTER_BENCHMARK}%`}>
            <span className="font-sans text-xs text-[#64748B]">Citizen&rsquo;s Charter target</span>
          </Tile>
          <Tile
            label="On-Time Completed"
            value={onTimeCompleted !== null ? `${exactOnTime === null ? '~' : ''}${onTimeCompleted.toLocaleString('en-PH')}` : '-'}
          >
            <span className="font-sans text-xs text-[#64748B]">
              {completedTotal !== null ? `of ${completedTotal.toLocaleString('en-PH')} completed${exactOnTime === null ? ' (approx.)' : ''}` : ''}
            </span>
          </Tile>
        </div>
      ) : null}
      {shortHistory ? (
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4" data-testid="trend-short-history">
          <p className="font-sans text-sm font-semibold text-[#202938]">
            Only {pointsWithData.map((p) => p.label).join(' and ')} {pointsWithData.length === 1 ? 'has' : 'have'} completed transactions so far.
          </p>
          <p className="mt-1 font-sans text-xs text-[#64748B]">
            A trend line appears after at least 3 months have completed transactions. Charter target: {CHARTER_BENCHMARK}% on time.
          </p>
        </div>
      ) : (
        <TrendChart
          data={trend}
          series={[{ key: 'value', name: 'Monthly on-time rate', color: SERIES_COLORS.actual }]}
          benchmark={CHARTER_BENCHMARK}
          ariaLabel={`Line chart of monthly on-time rate against ${CHARTER_BENCHMARK}% Charter target. Latest value ${fmt(pulse.current)}.`}
        />
      )}
    </ChartCard>
  );
}
