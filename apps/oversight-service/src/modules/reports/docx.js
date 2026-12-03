// UAT-08: Word export of a report, laid out like the printed report sheet of the Reports screen: the PUP seal and name, the title,
// the office, period, version, generated and published lines, the figures table, the notes and the Prepared by / Noted by lines.
// Written as a real .docx by docx (exact version in package.json). Colours are the system's PUP maroon.
import {
  AlignmentType, BorderStyle, Document, ImageRun, Packer, PageOrientation, Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow,
  TextRun, VerticalAlign, WidthType,
} from 'docx';
import { formatDateTime, FIGURE_HEADS, MAROON, MAROON_TINT, REPORT_NOTES, REPORT_TITLE, UNIVERSITY_LINE, figureRows, periodSentence, publishedSentence, versionSentence } from './report-text.js';
import { PUP_LOGO_PNG } from './pup-logo.js';

export const DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const BODY = 'Calibri';
const HEADING = 'Cambria';
const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const NO_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE };
const GRID = { style: BorderStyle.SINGLE, size: 4, color: 'D9C4C4' };
const text = (value) => (value === null || value === undefined ? '' : String(value));

const run = (value, options = {}) => new TextRun({ text: text(value), font: BODY, size: 20, ...options });
const line = (children, options = {}) => new Paragraph({ children, spacing: { after: 40 }, ...options });

function headerBlock(report) {
  const seal = new ImageRun({ type: 'png', data: PUP_LOGO_PNG, transformation: { width: 64, height: 64 }, altText: { title: 'PUP seal', description: 'Seal of the Polytechnic University of the Philippines', name: 'pup-seal' } });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { ...NO_BORDERS, insideHorizontal: NONE, insideVertical: NONE },
    rows: [new TableRow({
      children: [
        new TableCell({ width: { size: 12, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ children: [seal] })] }),
        new TableCell({
          width: { size: 88, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, verticalAlign: VerticalAlign.CENTER,
          children: [
            line([run(UNIVERSITY_LINE, { bold: true, size: 18, color: '4A0808' })]),
            line([run(REPORT_TITLE, { font: HEADING, size: 40, color: MAROON })], { spacing: { after: 0 } }),
            line([run(report.office_name || 'Office name unavailable (historical record)', { bold: true, size: 24 })]),
          ],
        }),
      ],
    })],
  });
}

function factsBlock(report) {
  const fact = (label, value) => line([run(`${label}: `, { bold: true }), run(value)]);
  const left = [fact('Period', periodSentence(report)), fact('Generated', formatDateTime(report.generated_at) || '-')];
  const right = [fact('Version', versionSentence(report))];
  if (report.published_at) right.push(fact('Published', publishedSentence(report)));
  const cell = (children) => new TableCell({ width: { size: 50, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, children });
  return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: { ...NO_BORDERS, insideHorizontal: NONE, insideVertical: NONE }, rows: [new TableRow({ children: [cell(left), cell(right)] })] });
}

function figuresTable(report) {
  const cell = (value, { head = false, total = false, first = false } = {}) => new TableCell({
    shading: head ? { type: ShadingType.CLEAR, fill: MAROON, color: 'auto' } : total ? { type: ShadingType.CLEAR, fill: MAROON_TINT, color: 'auto' } : undefined,
    borders: { top: GRID, bottom: GRID, left: GRID, right: GRID },
    verticalAlign: VerticalAlign.CENTER,
    margins: { top: 50, bottom: 50, left: 70, right: 70 },
    children: [new Paragraph({ alignment: first ? AlignmentType.LEFT : AlignmentType.RIGHT, children: [run(value, { size: 17, bold: head || total, color: head ? 'FFFFFF' : undefined })] })],
  });
  const rows = figureRows(report);
  const widths = [2400, ...FIGURE_HEADS.map(() => 1100)];
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.AUTOFIT,
    columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: ['Service', ...FIGURE_HEADS].map((label, i) => cell(label, { head: true, first: i === 0 })) }),
      ...rows.map((r) => new TableRow({ cantSplit: true, children: [cell(r.label, { total: r.total, first: true }), ...r.cells.map((v) => cell(v, { total: r.total }))] })),
    ],
  });
}

function signatureBlock() {
  const slot = (label, role) => new TableCell({
    width: { size: 50, type: WidthType.PERCENTAGE },
    borders: { top: { style: BorderStyle.SINGLE, size: 6, color: MAROON }, bottom: NONE, left: NONE, right: NONE },
    margins: { top: 60, left: 0, right: 400 },
    children: [line([run(label, { bold: true, size: 22 })]), ...(role ? [line([run(role, { color: '555555' })])] : [])],
  });
  const gap = new TableCell({ width: { size: 4, type: WidthType.PERCENTAGE }, borders: NO_BORDERS, children: [new Paragraph('')] });
  return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: { ...NO_BORDERS, insideHorizontal: NONE, insideVertical: NONE }, rows: [new TableRow({ children: [slot('Prepared by', 'Office Head'), gap, slot('Noted by', '')] })] });
}

/** @returns {Promise<Buffer>} */
export async function reportToDocx(report) {
  const notes = [...REPORT_NOTES, ...(report.figures?.basis ? [report.figures.basis] : [])];
  const spacer = (after = 160) => new Paragraph({ children: [], spacing: { after } });
  const children = [
    headerBlock(report),
    new Paragraph({ children: [], border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: MAROON, space: 1 } }, spacing: { after: 140 } }),
    factsBlock(report),
    ...(report.status === 'DRAFT' ? [spacer(60), line([run('Draft: the figures are not official until the report is published.', { bold: true, color: MAROON })])] : []),
    ...(report.supersede_reason ? [spacer(60), line([run('Reason for this version: ', { bold: true }), run(report.supersede_reason)])] : []),
    spacer(120),
    figuresTable(report),
    spacer(160),
    ...notes.map((note) => new Paragraph({ children: [run(note, { size: 17, color: '444444' })], bullet: { level: 0 }, spacing: { after: 40 } })),
    spacer(500),
    signatureBlock(),
  ];
  const document = new Document({
    creator: 'CCCMS',
    title: `${REPORT_TITLE} - ${report.office_name ?? ''}`.trim(),
    styles: { default: { document: { run: { font: BODY, size: 20 } } } },
    sections: [{
      properties: { page: { size: { orientation: PageOrientation.LANDSCAPE }, margin: { top: 720, bottom: 720, left: 900, right: 900 } } },
      children,
    }],
  });
  return Packer.toBuffer(document);
}
