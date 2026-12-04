// The one table design every CCMS list uses (the Audit Logs table is the reference). Pages bring their columns
// and rows; the container, header, separators, row look and the pagination footer come from here:
//
//   <TableShell footer={<Pager ... />}>
//     <Table busy={loading} minWidth="40rem" head={<tr><Th>Name</Th><Th align="right">Actions</Th></tr>}>
//       <tr className="tr-row"><td className="td">...</td></tr>
//     </Table>
//   </TableShell>
//
// The look itself lives in globals.css (table-shell, table-head, th, td, tr-row), so the colours, borders and
// spacing are changed in one place.

/** The white, warm-bordered, rounded container. It clips the header and rows to the rounded corners and holds the footer (pagination). */
export default function TableShell({ children, footer = null, className = '' }) {
  return (
    <div className={`table-shell ${className}`.trim()}>
      {children}
      {footer}
    </div>
  );
}

/** One header cell: uppercase white label on the shared burgundy header, with a thin separator. */
export function Th({ align = 'left', className = '', children, ...props }) {
  const alignClass = align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : '';
  return (
    <th scope="col" className={`th ${alignClass} ${className}`.trim()} {...props}>
      {children}
    </th>
  );
}

/** A row's own heading cell in the body (a grid like the Insights heatmap): a real row header, styled as a strong body cell. */
export function RowHeader({ className = '', children, ...props }) {
  return (
    <th scope="row" className={`td whitespace-nowrap text-left font-semibold text-ink ${className}`.trim()} {...props}>
      {children}
    </th>
  );
}

/** A full-width section heading row inside the body (grouping the rows below it, e.g. the Roles and permissions matrix). */
export function GroupRow({ colSpan, children, className = '' }) {
  return (
    <tr className="bg-surface-muted">
      <th scope="colgroup" colSpan={colSpan} className={`td py-2 text-left font-sans text-[11px] font-bold not-italic uppercase tracking-wider text-ink-muted ${className}`.trim()}>
        {children}
      </th>
    </tr>
  );
}

/** The scrolling table: shared burgundy header (head is a <tr>), white body with hairline separators. Wide tables scroll inside the shell. */
export function Table({ head, children, busy = false, minWidth, label, className = '', colGroup = null }) {
  return (
    // relative: visually hidden labels (a sr-only header like "Details") are positioned inside this box, so they
    // scroll with the table instead of widening the whole page on a phone.
    <div className="relative overflow-x-auto">
      <table className={`w-full font-sans text-left ${className}`.trim()} style={minWidth ? { minWidth } : undefined} aria-busy={busy || undefined} aria-label={label}>
        {colGroup}
        <thead className="table-head">{head}</thead>
        <tbody className="divide-y divide-table-divider bg-white">{children}</tbody>
      </table>
    </div>
  );
}
