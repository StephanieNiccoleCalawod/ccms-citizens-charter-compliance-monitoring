'use client';

import { useState } from 'react';
import { resolveTicketServices } from '../../lib/ui/queue.js';

/**
 * Displays the persisted requested service(s) of a queue ticket for Stage 2 (Waiting) and Stage 4 (Now Serving).
 * Never substitutes visitor notes, infers from prefixes, or invents mock names; renders a neutral fallback when absent.
 */
export default function TicketRequestedServices({ ticket, variant = 'called' }) {
  const info = resolveTicketServices(ticket);
  const [expanded, setExpanded] = useState(false);
  const isCalled = variant === 'called';

  return (
    <div
      data-testid="ticket-requested-services"
      className={
        isCalled
          ? 'mt-2.5 rounded-lg border border-[#E2E8F0] bg-white/95 px-3 py-2'
          : 'mt-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="font-sans text-[10px] font-bold uppercase tracking-wider text-[#55637A]">
          {info.heading}
        </span>
        {info.isMultiple ? (
          <span
            data-testid="ticket-service-count"
            className="inline-flex items-center rounded-full border border-[#F3C5C5] bg-[#FDF2F2] px-2 py-0.5 font-sans text-[10px] font-bold tabular-nums text-[#800000]"
          >
            {info.count} services
          </span>
        ) : null}
      </div>

      {!info.hasServices ? (
        <p data-testid="ticket-service-fallback" className="mt-0.5 font-sans text-xs text-[#64748B]">
          {info.fallback}
        </p>
      ) : !info.isMultiple ? (
        <p
          data-testid="ticket-service-name"
          className={`mt-0.5 font-sans leading-snug break-words text-[#202938] ${
            isCalled ? 'text-sm font-medium' : 'text-xs font-medium'
          }`}
        >
          {info.items[0].service_name}
        </p>
      ) : (
        <>
          <ul data-testid="ticket-service-list" className="mt-1 space-y-1">
            {(expanded || !info.canExpand ? info.items : info.visibleWhenCollapsed).map((svc, idx) => (
              <li
                key={svc.service_id || `${svc.service_name}-${idx}`}
                className="flex items-start gap-2 font-sans text-[#202938]"
              >
                <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#800000]" />
                <span
                  data-testid="ticket-service-name"
                  className={`min-w-0 leading-snug break-words ${
                    isCalled ? 'text-sm font-medium' : 'text-xs font-medium'
                  }`}
                >
                  {svc.service_name}
                </span>
              </li>
            ))}
          </ul>
          {info.canExpand ? (
            <button
              type="button"
              data-testid="ticket-services-toggle"
              aria-expanded={expanded}
              onClick={() => setExpanded((prev) => !prev)}
              className="mt-1.5 inline-flex cursor-pointer items-center gap-1 rounded font-sans text-[11px] font-semibold text-[#800000] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#800000]"
            >
              {expanded
                ? 'Show fewer services'
                : `View all ${info.count} services (+${info.hiddenCount} more)`}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}
