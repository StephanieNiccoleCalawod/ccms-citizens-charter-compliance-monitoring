import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8');

test('Executive uses the shared queue console with read-only controls and selected-office viewing actions', () => {
  const page = read('app/queue/page.js');
  const panel = read('components/queue/QueuePanel.js');
  assert.match(page, /<QueuePanel user=\{user\}/);
  assert.match(panel, /const readOnly = user\.role === ROLES\.EXECUTIVE/);
  assert.match(panel, /const campus = isSuperAdmin \|\| readOnly/);
  assert.match(panel, /readOnly \? 'View queue' : 'Open counter console'/);
  assert.match(panel, /Back to All Offices/);
  assert.match(panel, /\{!readOnly \? \([\s\S]*?title="Issue Ticket"/);
  assert.match(panel, /\{!readOnly \? \(data\.waiting\[0\] \? \(/);
  assert.match(panel, /href=\{`\/queue\/\$\{encodeURIComponent\(activeOffice\.office_code\)\}\/now-serving`\}/);
  assert.match(panel, /officeCode: resolvedOffice\.office_code/);
  assert.match(panel, /REFRESH_MS = 15_000/);
});
