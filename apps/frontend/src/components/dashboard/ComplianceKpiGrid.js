import EmptyState from '../ui/EmptyState.js';
import StatCard from '../ui/StatCard.js';

const n = (value) => (value === null || value === undefined ? '-' : Number(value).toLocaleString('en-PH'));

/** The change since the previous period, with an arrow and words (never colour alone). */
export function Delta({ change, previous = null, suffix = '', directional = false }) {
  if (change === null || change === undefined || previous === 0) {
    return <span className="text-xs text-slate-500">No earlier period to compare</span>;
  }
  const same = change === 0;
  const up = change > 0;
  const color = !directional || same ? 'text-slate-600' : up ? 'text-emerald-700' : 'text-red-700';
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold ${color}`}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d={same ? 'M5 12h14' : up ? 'M12 19V5M5 12l7-7 7 7' : 'M12 5v14M5 12l7 7 7-7'} />
      </svg>
      {same ? 'No change' : `${up ? 'Up' : 'Down'} ${Math.abs(change)}${suffix}`}
      <span className="font-normal text-slate-500">vs previous period</span>
    </span>
  );
}

function Kpi({ k }) {
  const change = k.value !== null && k.value !== undefined && k.previous !== null && k.previous !== undefined
    ? Math.round((k.value - k.previous) * 10) / 10
    : null;
  const isRateKpi = k.target != null;
  const noRateData = isRateKpi && (k.value === null || k.value === undefined || k.completedTotal === 0);
  const onTarget = isRateKpi && !noRateData && Number(k.value) >= k.target;

  return (
    <StatCard
      label={k.label}
      value={noRateData ? '—' : `${n(k.value)}${k.value !== null && k.value !== undefined ? k.unit : ''}`}
      tone={k.tone ?? 'default'}
      testId={k.testId}
      calculation={k.calculation}
      className="justify-between"
    >
      {isRateKpi ? (
        noRateData ? (
          <span className="text-xs text-slate-500">No completed transactions in this period</span>
        ) : (
          <div className="space-y-1.5">
            <p className="text-xs tabular-nums text-slate-600">
              {k.onTimeCount !== null ? `${k.onTimeApproximate ? 'About ' : ''}${n(k.onTimeCount)} of ${n(k.completedTotal)} on time · ` : ''}
              Charter target: {k.target}%
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="kpi-ontime-status"
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                  onTarget
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-[#F0DDB0] bg-[#FFFBEB] text-[#92400E]'
                }`}
              >
                <span aria-hidden="true">{onTarget ? '✓' : '!'}</span>
                {onTarget ? 'On target' : 'Below target'}
              </span>
            </div>
            {change !== null ? <Delta change={change} previous={k.previous} suffix={k.unit === '%' ? ' points' : ''} directional /> : null}
          </div>
        )
      ) : (
        <div className="space-y-1">
          {k.badge ? (
            <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F4F5F8] px-2 py-0.5 text-xs font-semibold text-[#55637A]">
              {k.badge}
            </span>
          ) : null}
          <div>
            {change !== null || k.note === undefined
              ? <Delta change={change} previous={k.previous} suffix={k.unit === '%' ? ' points' : ''} directional={Boolean(k.directional)} />
              : <span className="text-xs text-slate-500">{k.note}</span>}
          </div>
        </div>
      )}
    </StatCard>
  );
}

/** Section 2: the four indicators share one row on desktop, while narrow screens retain a readable stacked layout. */
export default function ComplianceKpiGrid({ kpis }) {
  if (kpis.length === 0) {
    return (
      <EmptyState
        role="status"
        surface="card"
        icon="chart"
        title="No Indicators Available"
        data-testid="pulse-kpis-empty"
      >
        No compliance indicators are available for the selected scope yet.
      </EmptyState>
    );
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="kpi-grid">
      {kpis.slice(0, 4).map((k) => (
        <Kpi key={k.key} k={k} />
      ))}
    </div>
  );
}
