import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { ROLES } from 'ccms-shared';
import { parseMyLog } from '../src/modules/reports/my-log.js';
import { parsePeopleReport } from '../src/modules/reports/people.js';

const officeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const now = new Date('2026-12-03T16:30:00Z');
it('rejects future manual dates for every report role using Manila today', () => {
  for (const role of [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]) {
    const actor = { role, officeId, id };
    const query = new URLSearchParams({ from: '2026-12-01', to: '2026-12-05', ...(role === ROLES.SUPER_ADMIN ? { scope: 'office', whole_office: 'true' } : {}) });
    assert.throws(() => parsePeopleReport(query, actor, now), /End date cannot be after today/);
    if (role !== ROLES.SUPER_ADMIN) assert.throws(() => parseMyLog(query, actor, now), /End date cannot be after today/);
  }
  const actor = { role: ROLES.OFFICE_STAFF, officeId, id };
  assert.throws(() => parseMyLog(new URLSearchParams({ from: '2026-12-05', to: '2026-12-05' }), actor, now), /Start date cannot be after today/);
  assert.equal(parseMyLog(new URLSearchParams({ from: '2026-12-01', to: '2026-12-04' }), actor, now).to, '2026-12-04');
});
