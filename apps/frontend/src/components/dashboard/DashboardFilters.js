'use client';

import TermPeriodOptions from '../forms/TermPeriodOptions.js';

// One filter card for every dashboard view (Dashboard, Office Head): the controls in a row that wraps on small screens, and
// one compact row with the chosen period and its dates. The card is named for screen readers by its aria-label (no heading).

const ICON = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };

/** Width classes for one control. Period gets more room for academic-term names. */
export const FIELD = 'w-full min-w-0 sm:w-auto sm:flex-1 sm:basis-56 sm:max-w-[20rem]';
export const PERIOD_FIELD = 'w-full min-w-0 sm:w-auto sm:flex-[1.25] sm:basis-64 sm:max-w-[22rem]';

export default function DashboardFilterPanel({ 'data-testid': testId, summary, rangeTestId, note = null, children }) {
  return (
    <section role="group" aria-label="Dashboard analytics filters" className="card p-4" data-testid={testId}>
      <div className="flex flex-wrap items-start gap-3">{children}</div>
      {summary?.short || summary?.range || note ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line pt-3 text-xs text-ink-muted" data-testid="dashboard-period-summary">
          <svg {...ICON} className="h-4 w-4 shrink-0 text-ink-muted"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></svg>
          {summary?.short ? <span>Selected period: <span className="font-semibold text-ink">{summary.short}</span></span> : null}
          {summary?.range ? <span>Date range: <span className="font-medium text-ink" data-testid={rangeTestId}>{summary.range}</span></span> : null}
          {note}
        </div>
      ) : null}
    </section>
  );
}

/**
 * The Period select. Closed, it shows the short name ("A.Y. 2026–2027 · 1st Sem") over the native control; the list shows
 * each full name. The native <select> keeps its value and keyboard/screen-reader behaviour (its own text is only hidden).
 */
export function PeriodSelect({ id, value, onChange, presets, terms, summary, 'data-testid': testId }) {
  return (
    <div className="relative">
      <select
        id={id}
        className="input select-chevron text-transparent [&_optgroup]:text-ink [&_option]:text-ink"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        title={summary?.full || undefined}
        data-testid={testId}
      >
        {presets.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        <TermPeriodOptions terms={terms} full />
      </select>
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 right-9 flex items-center truncate px-3 text-sm text-ink" data-testid={testId ? `${testId}-shown` : undefined}>
        {summary?.short}
      </span>
    </div>
  );
}
