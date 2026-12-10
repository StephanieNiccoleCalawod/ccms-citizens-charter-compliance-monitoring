// DEF-13: every form with a required field shows the legend once; the listed forms mark their required fields (source checks).
import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.js')) out.push(p);
  }
  return out;
}
// Field components that carry a mark but are always used inside a form that shows the legend.
const PARTS = ['Field.js', 'AcademicTermSelect.js', 'OfficeCodeField.js', 'PasswordField.js', 'RegistryPicker.js'];

describe('DEF-13 required-field legend', () => {
  it('the wording', () => assert.ok(read('src/components/forms/Field.js').includes("export const REQUIRED_LEGEND = 'Fields marked * are required.';")));
  it('every file that marks a required field also shows the legend', () => {
    const missing = walk(join(root, 'src'))
      .filter((f) => !PARTS.some((p) => f.endsWith(p)))
      .filter((f) => { const s = readFileSync(f, 'utf8'); return s.includes('<RequiredMark') && !s.includes('<RequiredLegend'); });
    assert.deepEqual(missing, []);
  });
  it('the old hand-written legend is gone (one component)', () => {
    const hand = walk(join(root, 'src')).filter((f) => !f.endsWith('Field.js') && /Fields marked <span/.test(readFileSync(f, 'utf8')));
    assert.deepEqual(hand, []);
  });
  it('hold, cancel and complete reasons are marked', () => {
    const detail = read('src/components/transactions/TransactionDetail.js');
    for (const label of ['Outcome<RequiredMark />', 'Reason for disapproval<RequiredMark />', 'Ended (Philippine time)<RequiredMark />', 'Why is the end time entered by hand?<RequiredMark />']) assert.ok(detail.includes(label), label);
    assert.equal(detail.split('className="label mt-3">Reason<RequiredMark /></label>').length - 1, 2, 'hold and cancel reasons');
  });
  it('the listed forms mark their required fields', () => {
    assert.ok(read('src/app/accounts/page.js').includes('htmlFor="role">Role<RequiredMark /></label>'));
    assert.ok(read('src/app/calendar/Holidays.js').includes('Type<RequiredMark />'));
    assert.ok(read('src/components/complaints/ComplaintForm.js').includes('Enter your transaction tracking number<RequiredMark /></label>'));
    assert.ok(read('src/components/complaints/ComplaintsPage.js').includes('Reply<RequiredMark /></label>'));
    assert.ok(read('src/app/settings/Counters.js').includes('Counter label<RequiredMark /></label>'));
  });
});
