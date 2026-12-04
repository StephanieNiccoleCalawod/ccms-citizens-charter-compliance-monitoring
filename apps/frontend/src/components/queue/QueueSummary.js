import { formatDate } from '../../lib/ui/date-format.js';

export default function QueueSummary({ counts, called = [], queueDate, activeWindowLabel = '', executive = false }) {
  const regularWaiting = Math.max(0, Number(counts.waiting ?? 0) - Number(counts.waiting_priority ?? 0));
  return (
          <section
            aria-label="Queue summary"
            className="grid gap-4 sm:grid-cols-3"
            data-testid="queue-counts"
          >
            {/* Waiting Card */}
            <div className="card flex items-start justify-between p-5">
              <div>
                <span className="block font-sans text-[11px] font-bold uppercase tracking-wider text-[#55637A]">
                  Waiting
                </span>
                <p
                  data-testid="queue-count-waiting"
                  className="mt-1 font-sans text-3xl font-bold tabular-nums text-[#202938]"
                >
                  {counts.waiting}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 font-sans text-xs">
                  <span className="inline-flex items-center rounded-md border border-[#E2E8F0] bg-[#F4F5F8] px-2 py-0.5 font-semibold tabular-nums text-[#202938]">
                    {counts.waiting_priority} priority
                  </span>
                  <span className="text-[#55637A]">&middot; {regularWaiting} regular</span>
                </div>
              </div>
              <div
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#F0DDB0] bg-[#FFFBEB] text-[#D97706]"
              >
                <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="7.5" cy="6.5" r="2.5" />
                  <path d="M3 15.5c0-2.2 2-4 4.5-4s4.5 1.8 4.5 4" />
                  <circle cx="14" cy="7.5" r="2" />
                  <path d="M13.5 11.8c2 .2 3.5 1.7 3.5 3.7" />
                </svg>
              </div>
            </div>

            {/* Called Card */}
            <div className="card flex items-start justify-between p-5">
              <div>
                <span className="block font-sans text-[11px] font-bold uppercase tracking-wider text-[#55637A]">
                  {executive ? 'Currently served' : 'Called'}
                </span>
                <p
                  data-testid="queue-count-called"
                  className="mt-1 font-sans text-3xl font-bold tabular-nums text-pup-maroon"
                >
                  {counts.called}
                </p>
                <p className="mt-2 font-sans text-xs text-[#55637A]">
                  {called.length > 0
                    ? `Now serving ${called[0].ticket_no}${activeWindowLabel ? ` (${activeWindowLabel})` : ''}`
                    : 'Counter currently idle'}
                </p>
              </div>
              <div
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#F3C5C5] bg-[#FDF2F2] text-pup-maroon"
              >
                <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 11V9a1 1 0 0 1 1-1h2.5L12 4.5v11L6.5 12H4a1 1 0 0 1-1-1Z" />
                  <path d="M14.5 7.5a3.5 3.5 0 0 1 0 5" />
                </svg>
              </div>
            </div>

            {/* Served Card */}
            <div className="card flex items-start justify-between p-5">
              <div>
                <span className="block font-sans text-[11px] font-bold uppercase tracking-wider text-[#55637A]">
                  {executive ? 'Served today' : 'Served'}
                </span>
                <p
                  data-testid="queue-count-served"
                  className="mt-1 font-sans text-3xl font-bold tabular-nums text-emerald-700"
                >
                  {counts.served}
                </p>
                <p className="mt-2 font-sans text-xs text-[#55637A]">
                  Completed today ({formatDate(queueDate) || '-'})
                </p>
              </div>
              <div
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700"
              >
                <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="10" cy="10" r="7" />
                  <path d="m7 10 2 2 4-4" />
                </svg>
              </div>
            </div>
          </section>
  );
}
