'use client';

import TableShell, { Table, Th } from '../ui/TableShell.js';

/**
 * One report table, rendered from its shared column definition (ccms-shared/report-tables): the same headings, cells, row
 * order and missing-value markers on the screen and on the printed page as in the Word file. Column widths come from the
 * same definition (a <colgroup>), so the portrait print layout needs no per-report CSS; long names wrap.
 */
export default function ReportTable({ table, label, testId, emptyText = '', minWidth = '44rem', leftAlignHeadings = false }) {
  const { columns, rows } = table;
  const right = (i) => columns[i]?.align === 'right';
  return (
    <div data-testid={testId}>
      <TableShell>
        <Table
          label={label}
          minWidth={minWidth}
          className="report-grid"
          colGroup={<colgroup>{columns.map((c) => <col key={c.key} style={c.width ? { width: `${c.width}%` } : undefined} />)}</colgroup>}
          head={<tr>{columns.map((c) => <Th key={c.key} align={leftAlignHeadings ? 'left' : c.align}>{c.heading}</Th>)}</tr>}
        >
          {rows.length === 0 && emptyText ? (
            <tr className="tr-row"><td className="td" colSpan={columns.length}>{emptyText}</td></tr>
          ) : rows.map((r) => r.group ? (
            <tr key={r.key} className="tr-summary font-bold"><th scope="rowgroup" colSpan={columns.length} className="td text-left">{r.cells[0]}</th></tr>
          ) : (
            <tr key={r.key} className={r.total ? 'tr-summary font-bold' : 'tr-row'}>
              {r.cells.map((v, i) => (
                <td key={columns[i]?.key ?? i} className={`td whitespace-normal break-words${right(i) ? ' text-right tabular-nums' : ''}${r.total ? ' font-bold' : i === 0 ? ' td-primary' : ''}`}>{v}</td>
              ))}
            </tr>
          ))}
        </Table>
      </TableShell>
    </div>
  );
}
