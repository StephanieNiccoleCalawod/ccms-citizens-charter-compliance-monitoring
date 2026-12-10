'use client';

import Link from 'next/link';
import { formatDateTime } from '../../lib/ui/date-format.js';
import ChartCard from '../charts/ChartCard.js';
import StatusBanner from '../feedback/StatusBanner.js';
import EmptyState from '../ui/EmptyState.js';

const n = (value) => Number(value || 0).toLocaleString('en-PH');

const CARD_TONE = Object.freeze({
  low: {
    card: 'border-emerald-200 bg-emerald-50/60',
    dot: 'bg-emerald-600',
    bar: 'bg-emerald-600',
    title: 'text-emerald-800',
    count: 'text-emerald-950',
  },
  medium: {
    card: 'border-[#F0DDB0] bg-[#FFFBEB]',
    dot: 'bg-amber-500',
    bar: 'bg-amber-400',
    title: 'text-[#92400E]',
    count: 'text-[#78350F]',
  },
  high: {
    card: 'border-pup-maroon-subtle bg-pup-maroon-light',
    dot: 'bg-red-700',
    bar: 'bg-red-600',
    title: 'text-[#991B1B]',
    count: 'text-pup-maroon',
  },
});

const FALLBACK_TONE = Object.freeze({
  card: 'border-pup-maroon-subtle bg-pup-maroon-light',
  dot: 'bg-pup-maroon',
  bar: 'bg-pup-maroon',
  title: 'text-pup-maroon-dark',
  count: 'text-pup-maroon',
});

/** Section 4, left: open transactions grouped by chance of finishing late with stacked distribution bar and summary cards. */
export default function LateRiskPanel({ lateRisk, loading = false, actionHref = '/late-risk' }) {
  const { categories = [], total = 0, state = 'ok', message = '', stale = false, asOf = null, officeName = '' } = lateRisk ?? {};

  const description = state === 'pick' ? (
    'Choose an office above to see which open transactions are likely to miss their Charter time limit.'
  ) : (
    <>
      {officeName ? (
        <>
          <span className="font-semibold text-[#202938]">{officeName}</span> &mdash;{' '}
        </>
      ) : null}
      <span className="font-bold text-[#202938]">{n(total)}</span> open transaction{total === 1 ? '' : 's'} grouped by how likely {total === 1 ? 'it is' : 'they are'} to miss the Charter time limit.
    </>
  );

  return (
    <ChartCard
      id="risk"
      title="Late risk"
      badge={(
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F4F5F8] px-2.5 py-0.5 font-sans text-xs font-semibold text-[#55637A]">
            Estimate
          </span>
          {state === 'ok' ? (
            <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F4F5F8] px-2 py-0.5 font-sans text-xs font-semibold tabular-nums text-[#55637A]">
              {n(total)} open
            </span>
          ) : null}
        </span>
      )}
      headerRight={actionHref ? (
        <Link href={actionHref} className="font-sans text-xs font-semibold text-pup-maroon hover:underline">
          See full list &rarr;
        </Link>
      ) : null}
      calculation={lateRisk?.calculation ?? null}
      calculationSubject="the chance of finishing late"
      description={description}
      empty={state === 'ok' && !loading && categories.length === 0}
      emptyVariant="success"
      emptyTitle="No Open Transactions"
      emptyMessage="There are currently no open transactions to assess."
      table={state === 'ok' && categories.length > 0 ? {
        caption: 'Open transactions by chance of finishing late',
        columns: [
          { key: 'label', label: 'Chance' },
          { key: 'count', label: 'Open transactions', align: 'right' },
          { key: 'description', label: 'Meaning' },
        ],
        rows: categories.map((c) => ({ label: `${c.mark ?? ''} ${c.label} chance`.trim(), count: n(c.count), description: c.description })),
      } : null}
      footer={(
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>Working time counts office hours only; holidays and weekends are excluded</span>
          {actionHref ? (
            <Link href={actionHref} className="font-semibold text-[#202938] hover:text-pup-maroon hover:underline">
              Open the list &rarr;
            </Link>
          ) : null}
        </div>
      )}
    >
      {loading && state !== 'ok' ? (
        <div className="space-y-2" role="status" aria-label="Loading chance of finishing late">
          <div className="h-44 animate-pulse rounded-lg bg-slate-100" />
        </div>
      ) : state === 'error' ? (
        <StatusBanner variant="error" message={message || 'The chance of finishing late is unavailable right now.'} />
      ) : state === 'pick' ? (
        <EmptyState surface="subtle" size="compact" icon="building" title="Choose an Office" data-testid="late-risk-pick-office">
          Choose an office above to see its chance of finishing late.
        </EmptyState>
      ) : (
        <div data-testid="dashboard-late-risk" className="space-y-4">
          {stale ? (
            <p className="text-xs text-amber-800">
              Showing saved results{asOf ? ` from ${formatDateTime(asOf)}` : ''}.
            </p>
          ) : null}

          <div className="space-y-1.5">
            <p className="font-sans text-xs font-medium text-[#55637A]">
              Open transactions grouped by chance of missing the Charter time limit
            </p>

            <div
              role="img"
              aria-label={`Stacked bar of open transactions by chance of finishing late: ${categories.map((c) => `${c.label} ${c.count} of ${total}`).join(', ')}.`}
              data-testid="late-risk-stacked-bar"
              className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-[#E2E8F0]"
            >
              {categories.map((c) => {
                if (!total || c.count <= 0) return null;
                const tone = CARD_TONE[c.key] ?? FALLBACK_TONE;
                const widthPct = Math.max(4, Math.round((c.count / total) * 1000) / 10);
                return (
                  <div
                    key={c.key}
                    style={{ width: `${widthPct}%` }}
                    title={`${c.label} chance: ${n(c.count)} of ${n(total)} open`}
                    className={`h-full transition-all ${tone.bar}`}
                  />
                );
              })}
            </div>
          </div>

          <ul className="grid gap-3 sm:grid-cols-3">
            {categories.map((c) => {
              const tone = CARD_TONE[c.key] ?? FALLBACK_TONE;
              const mark = c.mark ?? (c.key === 'low' ? '✓' : c.key === 'medium' ? '!' : '▲');
              return (
                <li
                  key={c.key}
                  data-testid={`late-risk-card-${c.key}`}
                  className={`flex flex-col justify-between rounded-xl border p-3.5 ${tone.card}`}
                >
                  <div>
                    <span className={`inline-flex items-center gap-1.5 font-sans text-xs font-bold ${tone.title}`}>
                      <span aria-hidden="true">{mark}</span>
                      <span>{c.label} chance</span>
                    </span>
                    <div className="mt-1.5 flex items-baseline gap-1.5">
                      <span className={`font-sans text-metric font-bold tabular-nums ${tone.count}`}>
                        {n(c.count)}
                      </span>
                      <span className="font-sans text-xs text-[#55637A]">
                        of {n(total)} open
                      </span>
                    </div>
                    <span className="sr-only">{c.label} chance: {n(c.count)} of {n(total)} open transactions</span>
                  </div>
                  {c.description ? (
                    <p className="mt-2 font-sans text-xs leading-relaxed text-[#55637A]">
                      {c.description}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}
