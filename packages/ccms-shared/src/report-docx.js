// One Word (.docx) layout for every report (Office Report from oversight-service, Report by Person and Transaction Report
// from the browser): portrait page, the official PUP Quezon City letterhead in the page header and its contact footer on
// every page (the same wording and artwork as the printed letterhead, apps/frontend/src/components/print/PrintLetterhead.js),
// the report title and header facts, one table with a maroon heading row that repeats on every page, wrapped text in
// fixed-width columns, the notes and the signature lines.
//
// The `docx` library is passed in by the caller (the browser imports it lazily, the server statically), so this shared
// package needs no copy of its own. The table itself comes from report-tables.js, the same definition the screen and the
// printed page use.
import { LETTERHEAD_BAGONG, LETTERHEAD_MARKS, LETTERHEAD_SEAL } from './report-letterhead.js';

export const DOCX_MAROON = '800000';
// The total row: the same light grey as the printed page's total row (globals.css .tr-summary in print).
export const DOCX_TOTAL_FILL = 'F1F5F9';
const GRID_COLOR = '94A3B8';
const RULE_COLOR = 'A6A6A6';
const BODY_FONT = 'Inter';
const LETTERHEAD_FONT = 'Cambria';

// A4 portrait in twentieths of a point, with the side margins of the printed page (10 mm).
const PAGE = { width: 11906, height: 16838, side: 567, top: 2268, bottom: 2155, header: 340, footer: 340 };

function bytesOf(base64) {
  const binary = globalThis.atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

const text = (value) => (value === null || value === undefined ? '' : String(value));

/**
 * @param {object} docx  the `docx` module (Document, Paragraph, Table, ...).
 * @param {object} spec
 *   title, subtitle, facts: [[label, value]], notices: [text], table: { columns: [{ heading, align, width }], rows: [{ cells, total }] },
 *   emptyText, afterTable: [text], notes: [text], signature: { preparedBy, notedBy, showNotedBy }, documentTitle
 * @returns the docx Document (pack it with docx.Packer.toBuffer / toBlob).
 */
export function buildReportDocument(docx, spec) {
  const {
    AlignmentType, BorderStyle, Document, Footer, Header, ImageRun, Paragraph, ShadingType, Table, TableCell, TableLayoutType,
    TableRow, TextRun, VerticalAlign, WidthType, PageOrientation, HeightRule,
  } = docx;
  const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const NO_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE };
  const GRID = { style: BorderStyle.SINGLE, size: 4, color: GRID_COLOR };
  const run = (value, options = {}) => new TextRun({ text: text(value), font: BODY_FONT, size: 20, ...options });
  const para = (children, options = {}) => new Paragraph({ children: Array.isArray(children) ? children : [children], spacing: { after: 40 }, ...options });
  const image = (art, width) => new ImageRun({ type: 'png', data: bytesOf(art.base64), transformation: { width, height: Math.round(width * art.height / art.width) } });
  const contentWidth = (spec.landscape ? PAGE.height : PAGE.width) - 2 * PAGE.side;
  const twips = (percent) => Math.round(contentWidth * percent / 100);
  const plainCell = (children, width, options = {}) => new TableCell({ width: { size: width, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER, children, ...options });

  // The letterhead, repeated on every page by Word itself (page header and footer).
  const letter = (value, size, bold = false) => para(run(value, { font: LETTERHEAD_FONT, size, bold, color: '000000' }), { spacing: { after: 0 } });
  const header = new Header({
    children: [
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, layout: TableLayoutType.FIXED, columnWidths: [twips(13), twips(67), twips(20)],
        rows: [new TableRow({ children: [
          plainCell([para(image(LETTERHEAD_SEAL, 76), { spacing: { after: 0 } })], 13),
          plainCell([
            letter('REPUBLIC OF THE PHILIPPINES', 18),
            letter('POLYTECHNIC UNIVERSITY OF THE PHILIPPINES', 20, true),
            letter('OFFICE OF THE VICE PRESIDENT FOR CAMPUSES', 20),
            letter('QUEZON CITY CAMPUS', 26, true),
          ], 67),
          plainCell([para(image(LETTERHEAD_BAGONG, 72), { alignment: AlignmentType.RIGHT, spacing: { after: 0 } })], 20),
        ] })],
      }),
      new Paragraph({ children: [], border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: RULE_COLOR, space: 1 } }, spacing: { after: 0 } }),
    ],
  });
  const small = (value) => para(run(value, { size: 14 }), { spacing: { after: 0 } });
  const footer = new Footer({
    children: [
      new Paragraph({ children: [], border: { top: { style: BorderStyle.SINGLE, size: 4, color: RULE_COLOR, space: 1 } }, spacing: { after: 40 } }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, layout: TableLayoutType.FIXED, columnWidths: [twips(55), twips(45)],
        rows: [new TableRow({ children: [
          plainCell([
            small('PUP Quezon City Campus, Don Fabian, Commonwealth, Quezon City 1121'),
            small('Land Line: 632 89527818 Email: quezoncity@pup.edu.ph'),
            small('Website: www.pup.edu.ph | Inquiries: https://bit.ly/PUPSINTA'),
            para(run('A LEADING COMPREHENSIVE POLYTECHNIC UNIVERSITY IN ASIA', { font: 'Times New Roman', size: 20 }), { spacing: { before: 40, after: 0 } }),
          ], 55),
          plainCell([para(image(LETTERHEAD_MARKS, 250), { alignment: AlignmentType.RIGHT, spacing: { after: 0 } })], 45),
        ] })],
      }),
      para(new TextRun({ children: ['Page ', docx.PageNumber.CURRENT, ' of ', docx.PageNumber.TOTAL_PAGES], font: BODY_FONT, size: 16 }), { alignment: AlignmentType.CENTER }),
    ],
  });

  // The report's own table: the shared column definition, maroon heading row repeated on each page, rows never split.
  function makeTable(model, emptyText) {
    const columns = model.columns;
    const cell = (value, column, { head = false, total = false } = {}) => new TableCell({
      width: { size: column.width ?? Math.floor(100 / Math.max(columns.length, 1)), type: WidthType.PERCENTAGE },
      shading: head ? { type: ShadingType.CLEAR, fill: DOCX_MAROON, color: 'auto' } : total ? { type: ShadingType.CLEAR, fill: DOCX_TOTAL_FILL, color: 'auto' } : undefined,
      borders: { top: GRID, bottom: GRID, left: GRID, right: GRID },
      verticalAlign: VerticalAlign.CENTER,
      margins: { top: 50, bottom: 50, left: 70, right: 70 },
      children: [new Paragraph({
        alignment: !head && column.align === 'right' ? AlignmentType.RIGHT : AlignmentType.LEFT,
        children: [run(value, { size: 20, bold: head || total, color: head ? 'FFFFFF' : undefined })],
      })],
    });
    const bodyRows = model.rows;
    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      columnWidths: columns.map((c) => twips(c.width ?? 100 / Math.max(columns.length, 1))),
      rows: [
        new TableRow({ tableHeader: true, cantSplit: true, children: columns.map((c) => cell(c.heading, c, { head: true })) }),
        ...(bodyRows.length
          ? bodyRows.map((r) => new TableRow({ cantSplit: true, children: r.group
            ? [new TableCell({ columnSpan: columns.length, shading: { type: ShadingType.CLEAR, fill: DOCX_TOTAL_FILL, color: 'auto' }, borders: { top: GRID, bottom: GRID, left: GRID, right: GRID }, margins: { top: 50, bottom: 50, left: 70, right: 70 }, children: [para(run(r.cells[0], { size: 20, bold: true }))] })]
            : r.cells.map((v, i) => cell(v, columns[i] ?? {}, { total: r.total })) }))
          : emptyText ? [new TableRow({ cantSplit: true, children: [new TableCell({ columnSpan: Math.max(columns.length, 1), borders: { top: GRID, bottom: GRID, left: GRID, right: GRID }, margins: { top: 50, bottom: 50, left: 70, right: 70 }, children: [para(run(emptyText, { size: 19 }))] })] })] : []),
      ],
    });
  }

  const fact = ([label, value]) => para([run(`${label}: `, { bold: true }), run(value)]);
  const facts = spec.facts ?? [];
  const half = Math.ceil(facts.length / 2);
  const factsTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, layout: TableLayoutType.FIXED, columnWidths: [twips(50), twips(50)],
    rows: [new TableRow({ children: [plainCell(facts.slice(0, half).map(fact), 50, { verticalAlign: VerticalAlign.TOP }), plainCell(facts.slice(half).map(fact), 50, { verticalAlign: VerticalAlign.TOP })] })],
  });

  const signature = spec.signature ?? {};
  const slot = (label, role) => new TableCell({
    width: { size: 46, type: WidthType.PERCENTAGE },
    borders: { top: { style: BorderStyle.SINGLE, size: 6, color: '000000' }, bottom: NONE, left: NONE, right: NONE },
    margins: { top: 60, left: 0, right: 200 },
    children: [para(run(label, { bold: true })), ...(role ? [para(run(role, { color: '444444' }))] : [])],
  });
  const gap = plainCell([new Paragraph('')], 8);
  const signatureTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, layout: TableLayoutType.FIXED, columnWidths: [twips(46), twips(8), twips(46)],
    rows: [new TableRow({ cantSplit: true, height: { value: 400, rule: HeightRule?.ATLEAST ?? 'atLeast' }, children: [
      slot('Prepared by', signature.preparedBy ?? ''), gap, signature.showNotedBy === false ? plainCell([new Paragraph('')], 46) : slot('Noted by', signature.notedBy ?? ''),
    ] })],
  });

  const spacer = (after) => new Paragraph({ children: [], spacing: { after } });
  const children = [
    para(run(spec.title, { bold: true, size: 26, color: DOCX_MAROON }), { spacing: { after: 20 } }),
    ...(spec.subtitle ? [para(run(spec.subtitle, { bold: true, size: 22 }))] : []),
    spacer(60),
    factsTable,
    ...(spec.notices ?? []).filter(Boolean).map((n) => para(run(n, { bold: true, color: DOCX_MAROON }), { spacing: { before: 60, after: 40 } })),
    spacer(120),
    ...(spec.sections ?? [{ table: spec.table, emptyText: spec.emptyText }]).flatMap(({ title, table, emptyText }) => [
      ...(title ? [para(run(title, { bold: true }), { keepNext: true, spacing: { before: 140, after: 60 } })] : []),
      makeTable(table, emptyText),
    ]),
    ...(spec.afterTable ?? []).filter(Boolean).map((t) => para(run(t, { size: 19 }), { spacing: { before: 100, after: 40 } })),
    spacer(120),
    ...(spec.notes ?? []).filter(Boolean).map((note) => new Paragraph({ children: [run(note, { size: 17, color: '444444' })], bullet: { level: 0 }, spacing: { after: 40 } })),
    spacer(600),
    signatureTable,
  ];

  return new Document({
    creator: 'CCCMS',
    title: spec.documentTitle ?? spec.title,
    styles: { default: { document: { run: { font: BODY_FONT, size: 20 } } } },
    sections: [{
      properties: {
        page: {
          size: { width: PAGE.width, height: PAGE.height, orientation: spec.landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
          margin: { top: PAGE.top, bottom: PAGE.bottom, left: PAGE.side, right: PAGE.side, header: PAGE.header, footer: PAGE.footer },
        },
      },
      headers: { default: header },
      footers: { default: footer },
      children,
    }],
  });
}
