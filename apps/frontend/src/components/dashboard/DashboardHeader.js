import { updatedLabel } from '../../lib/ui/analytics.js';

const REFRESHING = 'Refreshing…';
const IDLE = 'Refreshes every minute';

/**
 * Section 1, as one toolbar: which offices the figures cover and when they were last refreshed (TT10 12-hour time) on the
 * left; the Charter link and the actions (Export) on the right. The refresh words share one fixed-width slot, so switching
 * between "Refreshing…" and "Refreshes every minute" never moves anything.
 */
export default function DashboardHeader({ scope, scopeLabel = '', lastUpdated, refreshing, actions = null }) {
  const scopeText = scopeLabel || (scope.kind === 'office' ? 'your office only' : 'the whole campus');
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between" data-testid="dashboard-status">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
        <p className="min-w-0">
          <span className="font-semibold text-slate-900">Scope:</span> {scopeText}
        </p>
        <span aria-hidden="true" className="hidden h-4 w-px bg-line sm:block" />
        <p className="inline-flex items-center gap-2" aria-live="polite">
          <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full bg-pup-maroon transition-opacity ${refreshing ? 'opacity-100' : 'opacity-40'}`} />
          <span className="whitespace-nowrap" data-testid="insights-updated">{updatedLabel(lastUpdated)}</span>
          <span className="inline-grid text-xs text-slate-500">
            <span aria-hidden="true" className="invisible col-start-1 row-start-1 whitespace-nowrap">{IDLE}</span>
            <span className="col-start-1 row-start-1 whitespace-nowrap">{refreshing ? REFRESHING : IDLE}</span>
          </span>
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 md:justify-end">
        <a href="#charter" className="whitespace-nowrap text-xs font-semibold text-pup-maroon underline underline-offset-2" data-testid="dashboard-charter-link">
          Charter time limits by service
        </a>
        {actions}
      </div>
    </div>
  );
}
