// Required fields retain their marks without a repeated explanatory legend.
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
describe('required fields', () => {
  it('does not show the repeated required-field legend', () => {
    const matches = walk(join(root, 'src')).filter((f) => /RequiredLegend|Fields marked/.test(readFileSync(f, 'utf8')));
    assert.deepEqual(matches, []);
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
