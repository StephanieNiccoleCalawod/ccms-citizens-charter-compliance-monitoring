import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { DEFAULT_OUTSIDE_HOURS_MESSAGE, outsideHoursMessage } from '../../src/lib/ui/working-time.js';

// UAT-03: the confirmation dialog shows why "now" is outside working time, using the reason the 409
// OUTSIDE_WORKING_TIME answer carries (Operations working-time.js / Core engine/working-time.js explainOf()).
// Times on the wire are 24-hour HH:MM; the dialog must read in 12-hour time (Decision C32).
const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const TAIL = ' The time count starts at the next opening. Add anyway?';

describe('outsideHoursMessage (UAT-03)', () => {
  it('falls back to the old fixed sentence when there is no reason at all (an older Core deployment)', () => {
    assert.equal(outsideHoursMessage(null), DEFAULT_OUTSIDE_HOURS_MESSAGE);
    assert.equal(outsideHoursMessage(undefined), DEFAULT_OUTSIDE_HOURS_MESSAGE);
    assert.equal(DEFAULT_OUTSIDE_HOURS_MESSAGE, `It is outside working hours.${TAIL}`);
  });

  it('falls back on a code it does not recognize', () => {
    assert.equal(outsideHoursMessage({ code: 'SOMETHING_NEW' }), DEFAULT_OUTSIDE_HOURS_MESSAGE);
  });

  it('NON_WORKING_DAY: a closed day', () => {
    assert.equal(outsideHoursMessage({ code: 'NON_WORKING_DAY' }), `Today is not a working day for this office.${TAIL}`);
  });

  it('HOLIDAY: names the holiday when a description is sent', () => {
    assert.equal(outsideHoursMessage({ code: 'HOLIDAY', description: 'Bonifacio Day' }), `Today is a holiday (Bonifacio Day).${TAIL}`);
  });

  it('HOLIDAY: no parenthetical when the description is blank', () => {
    assert.equal(outsideHoursMessage({ code: 'HOLIDAY', description: '' }), `Today is a holiday.${TAIL}`);
    assert.equal(outsideHoursMessage({ code: 'HOLIDAY' }), `Today is a holiday.${TAIL}`);
  });

  it('SUSPENSION: a part-day suspension gives the 12-hour range and the name, e.g. the FMS test entry', () => {
    const reason = { code: 'SUSPENSION', description: 'FMS-TEST J7 Office Suspension', whole_day: false, from: '08:00', until: '20:00' };
    assert.equal(outsideHoursMessage(reason), `Work is suspended from 8:00 AM to 8:00 PM (FMS-TEST J7 Office Suspension).${TAIL}`);
  });

  it('SUSPENSION: a whole-day suspension has no time range', () => {
    assert.equal(outsideHoursMessage({ code: 'SUSPENSION', description: 'Typhoon', whole_day: true }), `Work is suspended today (Typhoon).${TAIL}`);
  });

  it('SUSPENSION: whole_day missing (an older Core answer) is treated as whole-day, not a broken range', () => {
    assert.equal(outsideHoursMessage({ code: 'SUSPENSION', description: 'Suspension' }), `Work is suspended today (Suspension).${TAIL}`);
  });

  it('SUSPENSION: falls back to the default sentence when a part-day suspension is missing a usable time', () => {
    assert.equal(outsideHoursMessage({ code: 'SUSPENSION', whole_day: false, from: '08:00', until: 'not-a-time' }), DEFAULT_OUTSIDE_HOURS_MESSAGE);
  });

  it('LUNCH_BREAK: the 12-hour range', () => {
    assert.equal(outsideHoursMessage({ code: 'LUNCH_BREAK', from: '12:00', until: '13:00' }), `The office is on its lunch break (12:00 PM to 1:00 PM).${TAIL}`);
  });

  it('LUNCH_BREAK: falls back when the times cannot be read', () => {
    assert.equal(outsideHoursMessage({ code: 'LUNCH_BREAK', from: null, until: null }), DEFAULT_OUTSIDE_HOURS_MESSAGE);
  });

  it('OUTSIDE_OFFICE_HOURS: the office hours, in 12-hour time', () => {
    assert.equal(outsideHoursMessage({ code: 'OUTSIDE_OFFICE_HOURS', opening_time: '08:00', closing_time: '17:00' }), `The office is open from 8:00 AM to 5:00 PM.${TAIL}`);
  });

  it('OUTSIDE_OFFICE_HOURS: midnight and noon read as 12:00 AM / 12:00 PM, never 0:00 or 24:00', () => {
    const msg = outsideHoursMessage({ code: 'OUTSIDE_OFFICE_HOURS', opening_time: '00:00', closing_time: '12:00' });
    assert.equal(msg, 'The office is open from 12:00 AM to 12:00 PM.' + TAIL);
  });

  it('never leaks a raw 24-hour HH:MM string into the sentence', () => {
    const cases = [
      { code: 'SUSPENSION', whole_day: false, from: '08:00', until: '20:00' },
      { code: 'LUNCH_BREAK', from: '12:00', until: '13:00' },
      { code: 'OUTSIDE_OFFICE_HOURS', opening_time: '08:00', closing_time: '17:00' },
    ];
    for (const reason of cases) assert.doesNotMatch(outsideHoursMessage(reason), /\d{2}:\d{2}(?!\s*[AP]M)/, JSON.stringify(reason));
  });

  it('description longer than 200 characters is cut (matches the server-side clean())', () => {
    const long = 'x'.repeat(250);
    const msg = outsideHoursMessage({ code: 'HOLIDAY', description: long });
    assert.ok(msg.includes('x'.repeat(200)) && !msg.includes('x'.repeat(201)), msg);
  });
});

describe('wiring: StartTransactionForm shows the server reason, not only the fixed sentence (UAT-03)', () => {
  const src = read('src/components/transactions/StartTransactionForm.js');

  it('builds the dialog message from the kept reason (DEF-08: through CONFIRM.addOutsideHours, which uses outsideHoursMessage)', () => {
    assert.match(src, /message=\{CONFIRM\.addOutsideHours\(outsideDraft\?\.reason\)\.message\}/);
    assert.match(read('src/lib/ui/tier1-confirm.js'), /message: outsideHoursMessage\(reason\)/);
  });

  it('keeps the 409 answer\'s details.reason alongside the draft body instead of discarding it', () => {
    assert.match(src, /setOutsideDraft\(\{ body, reason: err\.details\?\.reason \?\? null \}\)/);
  });

  it('confirming still resends the exact original body plus confirmOutsideHours', () => {
    assert.match(src, /sendStart\(\{ \.\.\.outsideDraft\.body, confirmOutsideHours: true \}\)/);
  });
});
