import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  MISSING, OFFICE_REPORT_COLUMNS, TRANSACTION_REPORT_COLUMNS, finishedEarlyText, manilaDate, manilaDateTime, manilaStamp, minutesText,
  officeDetailTable, officeReportScope, officeReportTable, peopleReportTable, staffDetailTable, staffServiceSummaryTable, transactionReportTable, transactionResultText,
} from '../src/report-tables.js';

const total = (cols) => cols.reduce((n, c) => n + c.width, 0);

describe('Manila dates', () => {
  it('formats instants in Asia/Manila whatever the machine time zone, and never invents a value', () => {
    assert.equal(manilaDateTime('2026-12-04T14:58:00Z'), '12/04/2026 10:58 PM');
    assert.equal(manilaDateTime('2026-12-04T16:30:00Z'), '12/05/2026 12:30 AM', 'past midnight in Manila is the next day');
    assert.equal(manilaDateTime(new Date('2026-12-04T04:05:00Z')), '12/04/2026 12:05 PM');
    assert.equal(manilaDate('2026-12-04T16:30:00Z'), '12/05/2026');
    assert.equal(manilaDateTime('2026-12-04T14:58:00'), '', 'no offset: refused, not read as local time');
    assert.equal(manilaDateTime(null), '');
    assert.equal(manilaStamp('2026-11-24 13:05'), '11/24/2026 1:05 PM');
    assert.equal(manilaStamp('2026-11-24'), '');
    assert.equal(minutesText(75), '1 h 15 min');
    assert.equal(minutesText(0), '0 min');
  });
});

describe('Office Report table', () => {
  const report = {
    office_id: 'o1', office_name: 'Registrar', generated_at: '2026-12-04T02:00:00Z',
    figures: {
      services: [{ service_id: 's1', service_name: 'Issuance of Official Transcript of Records', received: 15, results: { on_time: 10, late_total: 3, on_time_rate: 76.9 }, finished_early: { count: 6, percent: 46.2 } }],
      total: { received: 15, results: { on_time: 10, late_total: 3, on_time_rate: 76.9 }, finished_early: { count: 6, percent: 46.2 } },
    },
  };

  it('has the seven columns, filling a portrait page exactly', () => {
    assert.deepEqual(officeReportTable(report).headings, ['Service', 'Received', 'On time', 'Late', 'On-time rate', 'Finished early', 'Date created']);
    assert.equal(total(OFFICE_REPORT_COLUMNS), 100);
  });

  it('one row per service then the total; Date created is the report generation date on every row', () => {
    const { rows } = officeReportTable(report);
    assert.deepEqual(rows[0].cells, ['Issuance of Official Transcript of Records', '15', '10', '3', '76.9%', '6 (46.2%)', '12/04/2026']);
    assert.deepEqual(rows[1], { key: 'total', total: true, cells: ['Total (all services)', '15', '10', '3', '76.9%', '6 (46.2%)', '12/04/2026'] });
  });

  it('an older published report without a stored early figure, or no completion, shows "—"; no rate shows "No rate yet"', () => {
    assert.equal(finishedEarlyText({}), MISSING);
    assert.equal(finishedEarlyText({ finished_early: { count: 0, percent: null } }), MISSING);
    assert.equal(officeReportTable({ figures: { services: [], total: { results: {} } } }).rows[0].cells[4], 'No rate yet');
    assert.equal(officeReportTable({ figures: { total: {} } }).rows[0].cells[6], MISSING, 'no generation time: no invented date');
  });

  it('Whole Office: each service row names its office; the scope line says Whole Office', () => {
    const whole = { office_id: null, figures: { services: [{ service_id: 's', service_name: 'Transcript', office_name: 'Registrar' }], total: {} } };
    assert.deepEqual(officeReportTable(whole).rows.slice(0, 2).map((r) => [r.group || false, r.cells[0]]), [[true, 'Registrar'], [false, 'Transcript']]);
    assert.equal(officeReportScope(whole), 'All Offices');
    assert.equal(officeReportScope(report), 'Registrar · Whole Service');
    assert.equal(officeReportScope({ ...report, service_id: 's1', service_name: 'Transcript' }), 'Registrar · Transcript');
  });

  it('groups interleaved services by office and keeps the grand total', () => {
    const rows = officeReportTable({ office_id: null, figures: { services: [
      { office_id: 'b', office_name: 'B Office', service_id: '1', service_name: 'One' },
      { office_id: 'a', office_name: 'A Office', service_id: '2', service_name: 'Two' },
      { office_id: 'b', office_name: 'B Office', service_id: '3', service_name: 'Three' },
    ], total: { received: 3 } } }).rows;
    assert.deepEqual(rows.map((r) => r.cells[0]), ['A Office', 'Two', 'B Office', 'One', 'Three', 'Total (all services)']);
    assert.equal(rows.at(-1).cells[1], '3');
  });
});

it('office detail displays snapshot values without inventing missing deadlines', () => {
  const report = { figures: { services: [{ office_id: 'o', service_id: 's', service_name: 'Certificate' }], detail_records: [
    { office_id: 'o', service_id: 's', tracking_no: 'REF-1', started_at: '2026-11-01T00:00:00Z', ended_at: '2026-11-01T01:00:00Z', status: 'COMPLETED', outcome: 'GRANTED', is_compliant: true, variance_minutes: -5, elapsed_working_minutes: 60 },
  ] } };
  const table = officeDetailTable(report);
  assert.equal(total(table.columns), 100);
  assert.deepEqual(table.rows[0].cells, ['1', 'REF-1', 'Certificate', '11/01/2026 8:00 AM', MISSING, '11/01/2026 9:00 AM', '1 h 0 min', 'Granted', 'Early']);
});

describe('format preview tables', () => {
  it('keeps every record across pages, repeats group headings and numbers records continuously', () => {
    const services = ['A', 'B'].map((office) => ({ office_id: office, office_name: office, service_id: office, service_name: 'Clearance' }));
    const detail_records = Array.from({ length: 132 }, (_, i) => ({ ...services[i % 2], tracking_no: String(i), status: 'CANCELLED', ended_at: '2026-11-01T01:00:00Z' }));
    const report = { office_id: null, figures: { services, detail_records } };
    const all = officeDetailTable(report, { groupByService: true });
    const pages = Array.from({ length: 6 }, (_, i) => officeDetailTable(report, { groupByService: true, page: i + 1, pageSize: 25 }));
    const data = pages.flatMap((p) => p.rows.filter((r) => !r.group));
    assert.deepEqual(data, all.rows.filter((r) => !r.group));
    assert.equal(new Set(data.map((r) => r.cells[1])).size, 132);
    assert.equal(data.at(-1).cells[0], '132');
    assert.ok(pages.every((p) => p.rows[0].group && p.totalRecords === 132));
    assert.deepEqual(all.rows.filter((r) => r.group).map((r) => r.cells[0]), ['A — Clearance', 'B — Clearance']);
    assert.ok(data.every((r) => r.cells[5] === MISSING), 'a cancellation timestamp is not a completion');
  });

  it('uses staff wall-clock dates and exclusive timing categories from the own-log snapshot', () => {
    const report = { transactions: [
      { tracking_no: '1', service_name: 'A', started_manila: '2026-11-01 08:00', ended_manila: '2026-11-01 08:05', status: 'COMPLETED', working_minutes: 5, outcome: 'GRANTED', result: 'EARLY' },
      { tracking_no: '2', service_name: 'A', status: 'COMPLETED', result: 'ON_TIME' },
      { tracking_no: '3', service_name: 'B', status: 'COMPLETED', result: 'PENDING' },
    ], totals: { transactions: 3, completed: 3, on_time: 1, early: 1, late: 0 } };
    assert.deepEqual(staffDetailTable(report).rows[0].cells, ['1', '1', 'A', '11/01/2026 8:00 AM', MISSING, '11/01/2026 8:05 AM', '5 min', 'Granted', 'Early']);
    assert.equal(staffDetailTable(report).rows[2].cells[8], 'Pending result');
    assert.deepEqual(staffServiceSummaryTable(report).rows.map((r) => r.cells), [
      ['A', '2', '2', '1', '1', '0'], ['B', '1', '1', '0', '0', '0'], ['Total (all services)', '3', '3', '1', '1', '0'],
    ]);
    assert.equal(staffDetailTable({ transactions: [] }).rows.length, 0);
  });
});

describe('Report by Person table', () => {
  const items = [
    { person_id: 'p3', person_name: 'Zed', office_id: 'O1', handled: 12, on_time: 9, on_time_percent: 75, early: 5, early_percent: 41.7, late: 2, rating_average: 4.8, rating_count: 6, linked_complaints: 0, median_working_minutes: 45, paused_minutes: 15, auto_closed: 0, cancelled: 1, open: 0 },
    { person_id: 'p1', person_name: 'Ana', office_id: 'o2', handled: 0 },
    { person_id: 'p2', person_name: 'Ben', office_id: 'o1', handled: 4, on_time: 0, on_time_percent: 0, early: 0, early_percent: 0, late: 1, rating_count: 0, linked_complaints: null },
  ];

  it('one office: seven columns sorted by person; no records keep the name with "—" figures', () => {
    const t = peopleReportTable({ scope: 'all_staff', office_id: 'o1', items });
    assert.deepEqual(t.headings, ['Person', 'Handled', 'Finished on time', 'Finished early', 'Finished late', 'Rating (answers)', 'Complaints']);
    assert.equal(total(t.columns), 100);
    assert.deepEqual(t.rows.map((r) => r.cells), [
      ['Ana', '—', '—', '—', '—', '—', '—'],
      ['Ben', '4', '0 (0%)', '0 (0%)', '1', '—', '—'],
      ['Zed', '12', '9 (75%)', '5 (41.7%)', '2', '4.8 (6)', '0'],
    ]);
    assert.deepEqual(t.detail.headings, ['Person', 'Handled', 'Finished on time', 'Finished early', 'Finished late', 'Typical processing time', 'Paused time', 'Closed automatically', 'Cancelled', 'Open now', 'Rating (answers)', 'Complaints']);
    assert.deepEqual(t.detail.rows[2].cells, ['Zed', '12', '9 (75%)', '5 (41.7%)', '2', '45 min', '15 min', '0', '1', '0', '4.8 (6)', '0']);
  });

  it('all offices (Super Admin Whole office): Office before Person in both lists, sorted by office then person', () => {
    const t = peopleReportTable({ scope: 'office', office_id: null, items }, { officeNames: new Map([['o1', 'Registrar'], ['o2', 'Accounting']]) });
    assert.equal(t.allOffices, true);
    assert.deepEqual(t.headings.slice(0, 2), ['Office', 'Person']);
    assert.equal(total(t.columns), 100);
    assert.deepEqual(t.rows.map((r) => r.cells.slice(0, 2)), [['Accounting', 'Ana'], ['Registrar', 'Ben'], ['Registrar', 'Zed']]);
    assert.deepEqual(t.detail.headings.slice(0, 2), ['Office', 'Person']);
    assert.equal(peopleReportTable({ scope: 'office', office_id: null, items: [{ person_id: 'x', person_name: 'X', office_id: 'gone', handled: 0 }] }).rows[0].cells[0], 'Office name not available');
  });
});

describe('Transaction Report table', () => {
  const row = { tracking_no: 'PUP-REG-1', service_name: 'Authentication of Academic Documents', status: 'COMPLETED', result: 'LATE', variance_minutes: 75,
    working_minutes: 195, created_manila: '2026-10-20 09:15', started_manila: '2026-10-16 13:15', ended_manila: '2026-10-16 16:30' };

  it('exactly five columns in order, filling a portrait page exactly', () => {
    assert.deepEqual(transactionReportTable({}).headings, ['Tracking number', 'Service', 'Date created', 'Working time', 'Result']);
    assert.equal(total(TRANSACTION_REPORT_COLUMNS), 100);
  });

  it('Date created is the stored creation time (a backdated entry: when it was recorded), never Started or Ended; "—" when missing', () => {
    assert.deepEqual(transactionReportTable({ transactions: [row] }).rows[0].cells,
      ['PUP-REG-1', 'Authentication of Academic Documents', '10/20/2026 9:15 AM', '3 h 15 min', 'Late']);
    assert.equal(transactionReportTable({ transactions: [{ ...row, created_manila: null }] }).rows[0].cells[2], MISSING);
    assert.equal(transactionReportTable({ transactions: [{ ...row, created_manila: undefined }] }).rows[0].cells[2], MISSING, 'a report saved before the field existed');
  });

  it('Result: Early, On time or Late only; "—" without a result', () => {
    assert.equal(transactionResultText({ ...row, result: 'EARLY', variance_minutes: -10 }), 'Early');
    assert.equal(transactionResultText({ ...row, result: 'ON_TIME', variance_minutes: 0 }), 'On time');
    assert.equal(transactionResultText({ ...row, standard_unit: 'days', variance_days: 1 }), 'Late');
    assert.equal(transactionResultText({ ...row, status: 'IN_PROGRESS' }), MISSING);
    assert.equal(transactionResultText({ ...row, result: 'PENDING' }), MISSING);
  });
});

describe('Report by Person: the anonymous "Other or former handlers" row', () => {
  const anonymous = { person_id: null, person_name: 'Other or former handlers', office_id: null, handled: 3, on_time: 2, late: 1 };
  const staff = { person_id: 'p1', person_name: 'Ana Reyes', office_id: 'o1', handled: 2, on_time: 2, late: 0 };
  it('all offices: its Office says All offices and it comes last', () => {
    const table = peopleReportTable({ scope: 'office', office_id: null, items: [anonymous, staff] }, { officeNames: new Map([['o1', 'Registrar']]) });
    assert.deepEqual(table.rows.map((r) => r.cells.slice(0, 2)), [['Registrar', 'Ana Reyes'], ['All offices', 'Other or former handlers']]);
  });
  it('one office: it comes last, with its figures', () => {
    const table = peopleReportTable({ scope: 'office', office_id: 'o1', items: [anonymous, staff] });
    assert.deepEqual(table.rows.map((r) => r.cells[0]), ['Ana Reyes', 'Other or former handlers']);
    assert.equal(table.rows[1].cells[1], '3');
  });
});
