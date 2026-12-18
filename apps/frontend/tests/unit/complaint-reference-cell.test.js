// The staff Complaints list shows a reference in two short lines, like an old 6-character one (display only).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { compactReference } from '../../src/lib/ui/complaints.js';

describe('compact complaint reference in the staff list', () => {
  it('an old reference is shown whole: "CMP-20261207-" over "2EYVZT"', () => {
    assert.deepEqual(compactReference('CMP-20261207-2EYVZT'), { head: 'CMP-20261207-', code: '2EYVZT', full: 'CMP-20261207-2EYVZT', shortened: false });
  });
  it('a long reference keeps two groups and "…"; the full one stays for the tooltip and screen readers', () => {
    const ref = compactReference('CMP-20261212-SWJ4-AUVQ-EAHD-6P3M');
    assert.equal(ref.head, 'CMP-20261212-');
    assert.equal(ref.code, 'SWJ4-AUVQ…');
    assert.equal(ref.full, 'CMP-20261212-SWJ4-AUVQ-EAHD-6P3M');
    assert.equal(ref.shortened, true);
  });
  it('anything else is shown as it is', () => {
    assert.deepEqual(compactReference('X-1'), { head: 'X-1', code: '', full: 'X-1', shortened: false });
    assert.equal(compactReference(null).head, '');
  });
  it('the list uses it, with the full reference as the tooltip', () => {
    const page = readFileSync(new URL('../../src/components/complaints/ComplaintsPage.js', import.meta.url), 'utf8');
    assert.ok(page.includes("render: (c) => <ReferenceCell reference={c.reference} />"));
    assert.ok(page.includes('title={ref.shortened ? ref.full : undefined}'));
    assert.ok(page.includes('<span className="sr-only">{ref.full}</span>'));
  });
});
