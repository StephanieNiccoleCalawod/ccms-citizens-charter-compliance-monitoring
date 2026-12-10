'use client';

export const DEFAULT_PAGE_SIZES = [10, 20, 50, 100];

function Chevron({ direction }) {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {direction === 'previous' ? <path d="m12 4-6 6 6 6" /> : <path d="m8 4 6 6-6 6" />}
    </svg>
  );
}

/** The page numbers to show: the first, the last, and the current page with one neighbour on each side; null marks a gap. */
export function pageWindow(page, pages) {
  const keep = [...new Set([1, pages, page - 1, page, page + 1])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const out = [];
  keep.forEach((n, i) => {
    const gap = i > 0 ? n - keep[i - 1] : 1;
    if (gap === 2) out.push(n - 1);
    else if (gap > 2) out.push(null);
    out.push(n);
  });
  return out;
}

/**
 * Shared server-side pagination footer for CCMS tables (put it in <TableShell footer={...}>).
 *
 * Standard layout (the reference): "Items per page:" with a compact list on the left; Previous, the current page
 * and Next on the right, the current page in maroon and the arrows muted (and dimmer when disabled).
 * It only reports what the person asked for: onPage(n) and onPageSizeChange(n). The page owns the request,
 * so filters and sorting stay as they are and the page decides to start again at page 1 when the size changes.
 *
 * The public services page uses this same pager for its cards (with its own page sizes, in whole grid rows).
 */
export default function Pager({
  page,
  pageSize,
  total,
  onPage,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZES,
  loading = false,
  showPageNumbers = false,
  className = '',
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  // The chosen size is always one of the choices, even when a page was opened with an unusual size.
  const sizes = pageSizeOptions.includes(pageSize) ? pageSizeOptions : [...pageSizeOptions, pageSize].sort((a, b) => a - b);

  return (
    <div className={`table-pager ${className}`.trim()}>
      <label className="inline-flex items-center gap-2 text-xs font-medium text-ink-muted">
        <span>Items per page:</span>
        <select
          aria-label="Items per page"
          className="page-size-select"
          value={pageSize}
          onChange={(event) => onPageSizeChange?.(Number(event.target.value))}
          disabled={!onPageSizeChange || loading}
        >
          {sizes.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </label>
      <p className="ml-auto text-xs font-medium tabular-nums text-ink-muted" aria-live="polite" data-testid="pagination-range">
        {first}&ndash;{last} of {total}
      </p>
      <nav aria-label="Pagination" className={`inline-flex items-center ${showPageNumbers ? 'gap-1' : 'gap-2'}`}>
        <button type="button" aria-label="Previous page" onClick={() => onPage(page - 1)} disabled={page <= 1 || loading} className="page-arrow">
          <Chevron direction="previous" />
        </button>
        {showPageNumbers ? (
          pageWindow(page, pages).map((n, i) =>
            n === null ? (
              <span key={`gap-${i}`} aria-hidden="true" className="inline-flex h-8 w-6 items-center justify-center text-xs text-slate-400">
                &hellip;
              </span>
            ) : n === page ? (
              <span key={n} className="page-current" aria-current="page" aria-label={`Page ${page} of ${pages}`}>
                {n}
              </span>
            ) : (
              <button key={n} type="button" onClick={() => onPage(n)} disabled={loading} aria-label={`Page ${n}`} className="page-arrow text-xs font-semibold tabular-nums text-ink">
                {n}
              </button>
            ),
          )
        ) : (
          <span className="page-current" aria-current="page" aria-label={`Page ${page} of ${pages}`}>
            {page}
          </span>
        )}
        <button type="button" aria-label="Next page" onClick={() => onPage(page + 1)} disabled={page >= pages || loading} className="page-arrow">
          <Chevron direction="next" />
        </button>
      </nav>
    </div>
  );
}
