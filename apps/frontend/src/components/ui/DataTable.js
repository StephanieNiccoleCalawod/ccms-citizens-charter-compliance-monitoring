'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Pager from '../navigation/Pager.js';
import TableShell, { Table, Th } from './TableShell.js';
import TableState from './TableState.js';

/**
 * Accessible truncated text cell with inline keyboard/touch expansion.
 * - Single-line CSS ellipsis while collapsed.
 * - The expand control only appears when the rendered text is actually clipped
 *   (scrollWidth > clientWidth), re-measured on resize and when the text changes.
 * - Full original text stays in the data, in the `title`, and in the toggle's aria-label.
 */
/** DEF-01: codes are secondary to names but must stay readable: darker than muted text, semibold, even digits. */
export const CODE_CLASS = 'text-slate-700 font-semibold tabular-nums';

export function TruncatedCell({
  text,
  subtitle,
  code, // DEF-01: an identifier shown after the subtitle, secondary to the name but readable (not muted)
  href,
  onClick,
  className = '',
}) {
  const [expanded, setExpanded] = useState(false);
  // Starts false so server and first client render match (no hydration mismatch).
  const [isTruncated, setIsTruncated] = useState(false);
  const textRef = useRef(null);

  useEffect(() => {
    const el = textRef.current;
    if (!el || expanded) return undefined; // an expanded cell is not clipped; keep the toggle
    const measure = () => setIsTruncated(el.scrollWidth > el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, expanded]);

  const showToggle = isTruncated || expanded;

  const content = (
    <span
      ref={textRef}
      className={`block td-primary hover:underline ${expanded ? 'whitespace-normal break-words' : 'truncate'}`}
    >
      {text}
    </span>
  );

  return (
    <div className={`min-w-0 ${className}`}>
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="min-w-0 flex-1" title={text}>
          {href ? (
            // A client-side navigation (every href here is a page inside this app), so moving to the detail
            // page never flashes a blank tab the way a full reload would.
            <Link href={href} className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon rounded">
              {content}
            </Link>
          ) : onClick ? (
            <button
              type="button"
              onClick={onClick}
              className="block text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon rounded w-full"
            >
              {content}
            </button>
          ) : (
            content
          )}
        </div>
        {showToggle ? (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setExpanded(!expanded);
            }}
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse title: ${text}` : `Expand title: ${text}`}
            className="shrink-0 rounded px-1 text-xs font-semibold text-ink-muted hover:bg-slate-100 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
          >
            {expanded ? '▲' : '…'}
          </button>
        ) : null}
      </div>
      {subtitle || code ? (
        <p className="td-secondary truncate" title={[subtitle, code].filter(Boolean).join(' · ')}>
          {subtitle}
          {subtitle && code ? ' · ' : null}
          {code ? <span className={CODE_CLASS} data-testid="cell-code">{code}</span> : null}
        </p>
      ) : null}
    </div>
  );
}

function SortIcon({ direction }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m7 8 3-3 3 3" className={direction === 'asc' ? 'text-gold opacity-100' : direction === 'desc' ? 'opacity-30' : 'opacity-55'} />
      <path d="m7 12 3 3 3-3" className={direction === 'desc' ? 'text-gold opacity-100' : direction === 'asc' ? 'opacity-30' : 'opacity-55'} />
    </svg>
  );
}

/** Placeholder rows while the first page loads: the same row height and cells as real rows, so nothing jumps when data arrives. */
// A column without its own width is given this much room (rem) when the table works out how wide it must be.
const DEFAULT_COLUMN_REM = 9;

/** rem of a column width such as '13rem' or '200px'; anything else (a percentage, none) falls back to the default. */
function columnRem(width) {
  const match = typeof width === 'string' ? /^(\d+(?:\.\d+)?)(rem|px)$/.exec(width.trim()) : null;
  if (!match) return DEFAULT_COLUMN_REM;
  return match[2] === 'px' ? Number(match[1]) / 16 : Number(match[1]);
}

/** The narrowest the table may get: its columns' own widths added up (or 35rem). Narrower screens scroll the table sideways instead of squeezing columns into each other. */
export function tableMinWidth(columns, minWidth = '35rem') {
  const wanted = columns.reduce((sum, col) => sum + columnRem(col.width), 0);
  const given = columnRem(minWidth);
  return `${Math.max(wanted, given)}rem`;
}

function SkeletonRows({ columns, rows = 4 }) {
  return Array.from({ length: rows }, (_, r) => (
    <tr key={`skeleton-${r}`} className="tr-row" aria-hidden="true">
      {columns.map((col, c) => (
        <td key={col.key || col.header || c} className="td">
          <span className={`block h-2.5 animate-pulse rounded-full bg-line motion-reduce:animate-none ${c === 0 ? 'w-3/4' : 'w-1/2'}`} />
        </td>
      ))}
    </tr>
  ));
}

/**
 * Column-driven table for the lists that need little more than a header and rows (Service Catalogue, Complaints, Reports,
 * Late-risk, Insights). It is a thin layer over the shared table design: <TableShell>, <Table>, <Th> and <Pager> decide how it
 * looks, so it looks like every other CCMS table. This component only maps columns and rows onto them and adds the optional
 * summary bar. columns: [{ key, header, width?, align?, className?, headerClassName?, sortable?, render?(item, index) }].
 * Sorting is controlled by the page (it may sort on the server or locally): pass sort={{ key, direction: 'asc' | 'desc' }} and
 * onSortChange(key); a sortable column's header becomes a button and announces its order with aria-sort.
 */
export default function DataTable({
  columns = [],
  data = [],
  keyExtractor = (item, idx) => item.id ?? item.service_id ?? idx,
  rowClassName = () => '',
  loading = false,
  loadingMessage = 'Loading…',
  emptyMessage = 'No records found.',
  emptyTitle = null,
  emptyVariant = 'neutral',
  emptyIcon,
  emptySupport = null,
  emptyAction = null,
  emptyActionLabel = null,
  onEmptyAction = null,
  emptyActionHref = null,
  emptyActionVariant = 'secondary',
  error = null,
  summaryText = null,
  totalCount = null,
  countLabel = 'records',
  summaryLeftSlot = null,
  summaryRightSlot = null,
  pagination = null, // { page, pageSize, total, onPage, onPageSizeChange, pageSizeOptions, loading }
  minWidth = '35rem',
  label,
  sort = null,
  onSortChange = null,
  className = '',
}) {
  const hasSummary = summaryText || summaryLeftSlot || totalCount !== null || summaryRightSlot;
  const colCount = columns.length;
  const alignClass = (col) => (col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left');
  const directionOf = (col) => (sort && sort.key === col.key ? sort.direction : null);
  const header = (col) => {
    if (!col.sortable || !onSortChange) return col.header;
    const direction = directionOf(col);
    const alignBtn = col.align === 'right' ? 'justify-end' : col.align === 'center' ? 'justify-center' : '';
    return (
      <button
        type="button"
        onClick={() => onSortChange(col.key)}
        className={`-mx-1 inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded px-1 text-inherit transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold ${alignBtn}`.trim()}
      >
        <span className="min-w-0">{col.header}</span>
        <SortIcon direction={direction} />
        <span className="sr-only">{direction ? `, sorted ${direction === 'asc' ? 'ascending' : 'descending'}` : ', select to sort'}</span>
      </button>
    );
  };

  return (
    <TableShell className={className} footer={pagination ? <Pager {...pagination} loading={loading || pagination.loading} /> : null}>
      {/* Optional summary bar above the header */}
      {hasSummary ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5">
          <div className="text-sm text-ink-muted">{summaryLeftSlot ?? (summaryText ? <p>{summaryText}</p> : null)}</div>
          <div>
            {summaryRightSlot ?? (
              totalCount !== null ? (
                <div className="text-right">
                  <span className="block text-base font-bold leading-tight tabular-nums text-ink">{totalCount}</span>
                  <span className="block text-xs leading-tight text-ink-muted">{countLabel}</span>
                </div>
              ) : null
            )}
          </div>
        </div>
      ) : null}

      <Table
        className="table-fixed"
        minWidth={tableMinWidth(columns, minWidth)}
        colGroup={<colgroup>{columns.map((col) => <col key={col.key || col.header} style={col.width ? { width: col.width } : undefined} />)}</colgroup>}
        busy={loading}
        label={label}
        head={
          <tr>
            {columns.map((col) => (
              <Th
                key={col.key || col.header}
                style={col.width ? { width: col.width } : undefined}
                className={`${alignClass(col)} ${col.headerClassName || ''}`.trim()}
                aria-sort={col.sortable && onSortChange ? (directionOf(col) === 'asc' ? 'ascending' : directionOf(col) === 'desc' ? 'descending' : 'none') : undefined}
              >
                {header(col)}
              </Th>
            ))}
          </tr>
        }
      >
        {error ? (
          <TableState colSpan={colCount} kind="error">{error}</TableState>
        ) : loading ? (
          <>
            <tr className="sr-only">
              <td colSpan={colCount} role="status">{loadingMessage}</td>
            </tr>
            <SkeletonRows columns={columns} />
          </>
        ) : data.length === 0 ? (
          <TableState
            colSpan={colCount}
            variant={emptyVariant}
            icon={emptyIcon}
            title={emptyTitle}
            supportingInfo={emptySupport}
            action={emptyAction}
            actionLabel={emptyActionLabel}
            onAction={onEmptyAction}
            actionHref={emptyActionHref}
            actionVariant={emptyActionVariant}
          >
            {emptyMessage}
          </TableState>
        ) : (
          data.map((item, idx) => {
            const customRowClass = typeof rowClassName === 'function' ? rowClassName(item, idx) : rowClassName;
            return (
              <tr key={keyExtractor(item, idx)} className={`tr-row ${customRowClass || ''}`.trim()}>
                {columns.map((col) => (
                  <td key={col.key || col.header} className={`td ${alignClass(col)} ${col.className || ''}`.trim()}>
                    {col.render ? col.render(item, idx) : item[col.key]}
                  </td>
                ))}
              </tr>
            );
          })
        )}
      </Table>
    </TableShell>
  );
}

DataTable.TruncatedCell = TruncatedCell;
