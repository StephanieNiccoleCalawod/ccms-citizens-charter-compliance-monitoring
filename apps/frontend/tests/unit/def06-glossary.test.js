import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { accessBadgeMeta } from '../../src/lib/ui/account.js';

import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(js|jsx)$/.test(name)) out.push(p);
  }
  return out;
}

// DEF-06 (PM sign-off 12/10): the front-end wording. Backend messages, emails and generated reports are BE Dev 1 / 2.
const GONE = ['Create CCCMS accounts', 'Add New Version', 'Update password', 'Update scope', 'Update office scope',
  'Update your requested services', 'Update the key', 'Transaction number', 'Office Citizen Complaints',
  'Yes (switch on)', 'Off (switch off)', 'Confirm Change'];

describe('DEF-06 glossary (front end)', () => {
  it('the old wording is gone from src', () => {
    const hits = [];
    for (const file of walk(join(root, 'src'))) {
      const text = readFileSync(file, 'utf8');
      for (const word of GONE) if (text.includes(word)) hits.push(`${file}: ${word}`);
    }
    assert.deepEqual(hits, []);
  });
  it('the approved wording is in place', () => {
    assert.ok(read('src/app/accounts/page.js').includes('Add CCCMS accounts'));
    assert.ok(read('src/app/services/[id]/page.js').includes('Add standard version'));
    assert.ok(read('src/components/account/ChangePasswordModal.js').includes('confirmLabel="Save changes"'));
    assert.ok(read('src/components/queue/TakeTicketForm.js').includes('Change your requested services'));
    assert.ok(read('src/lib/ui/sync-status.js').includes('Change the key'));
    for (const f of ['src/components/complaints/ComplaintsPage.js', 'src/components/reports/ServiceDetailSheet.js', 'src/lib/ui/report-download.js']) assert.ok(read(f).includes('Tracking number'), f);
    assert.ok(read('src/components/dashboard/office-head/ComplaintsTab.js').includes('Office Client Complaints &amp; Feedback Log'));
  });
  it('permission switches: Turn on / Turn off, Save changes, On / Off badge', () => {
    const modal = read('src/components/account/PermissionConfirmModal.js');
    assert.ok(modal.includes("(isEditingScope ? 'Save changes' : 'Turn on') : 'Turn off'"));
    assert.ok(modal.includes('confirmLabel={action}'));
    assert.equal(accessBadgeMeta({ switch: 'S' }, { S: true }).label, 'On');
    assert.equal(accessBadgeMeta({ switch: 'S' }, { S: false }).label, 'Off');
  });
  it('proper names stay', () => {
    assert.ok(read('src/app/layout.js').length > 0);
    const all = walk(join(root, 'src')).map((f) => readFileSync(f, 'utf8')).join('\n');
    for (const name of ["Citizen's Charter", 'Senior Citizen']) assert.ok(all.includes(name), name);
  });
});
