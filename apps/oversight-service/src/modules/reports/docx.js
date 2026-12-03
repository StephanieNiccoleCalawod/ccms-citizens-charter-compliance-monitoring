// UAT-08: Word export of a report. A landscape page with the office, period, version and status, then one table with the
// main figures per service and the total row. The Excel and CSV files carry every column; Word shows the ones that fit a page.
// Written as a real .docx by docx (exact version in package.json).
import { AlignmentType, Document, HeadingLevel, Packer, PageOrientation, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';
import { HEAD, reportTable, usDate } from './csv.js';

export const DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// Columns of the CSV table that are shown in Word (indexes into HEAD).
const SHOWN = ['Service', 'Received', 'On time', 'Late (including closed automatically)', '% finished on time', 'Cancelled', 'Pending now',
  'Average processing time (working minutes)', 'Processing time for 90% of transactions (working minutes)'];
const SHOWN_INDEX = SHOWN.map((label) => HEAD.indexOf(label));

const text = (value) => (value === null || value === undefined ? '' : String(value));
const PERIOD = { weekly: 'Weekly', monthly: 'Monthly', half_year: 'Half-year', annual: 'Annual', custom: 'Custom' };

const cell = (value, bold = false) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: text(value), bold, size: 18 })] })] });

/** @returns {Promise<Buffer>} */
export async function reportToDocx(report) {
  const { rows } = reportTable(report);
  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ tableHeader: true, children: SHOWN.map((label) => cell(label, true)) }),
      ...rows.map((line, i) => new TableRow({ children: SHOWN_INDEX.map((index) => cell(line[index], i === rows.length - 1)) })),
    ],
  });
  const facts = [
    ['Office', report.office_name || 'Office name unavailable (historical record)'],
    ['Period', `${PERIOD[report.period_type] ?? 'Period not recorded'}, ${usDate(report.from)} to ${usDate(report.to)}`],
    ['Version', report.version],
    ['Status', report.status ? `${report.status.charAt(0)}${report.status.slice(1).toLowerCase()}` : 'Status not recorded'],
  ];
  const document = new Document({
    creator: 'CCCMS',
    title: 'CCCMS Report',
    sections: [{
      properties: { page: { size: { orientation: PageOrientation.LANDSCAPE } } },
      children: [
        new Paragraph({ text: 'CCCMS Report', heading: HeadingLevel.HEADING_1, alignment: AlignmentType.LEFT }),
        ...facts.map(([label, value]) => new Paragraph({ children: [new TextRun({ text: `${label}: `, bold: true }), new TextRun({ text: text(value) })] })),
        new Paragraph({ text: '' }),
        table,
      ],
    }],
  });
  return Packer.toBuffer(document);
}
