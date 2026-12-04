import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { getCachedMe } from '../../src/lib/api/account.js';

// UAT-01: /me fails soft on the server now (c5b6cf2); this covers the front end's own part - a failed answer is
// never served back as if it were real data for the rest of the minute, and a page asks /me once, not up to four
// times (SessionGuard, AppShell and ReportsPage used to each call it on their own).
const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('getCachedMe (UAT-01)', () => {
  it('a failed call is not kept as the cached answer: the very next call retries instead of repeating the failure', async () => {
    let calls = 0; let clock = 1_000_000;
    let fail = true;
    const fetcher = async () => {
      calls += 1;
      if (fail) throw new Error('down');
      return { role: 'OFFICE_HEAD' };
    };
    const opts = { fetcher, now: () => clock, force: true };
    assert.equal(await getCachedMe(opts), null);
    assert.equal(calls, 1);
    // Still well inside the minute, but the previous call failed, so this one must try again, not reuse null.
    clock += 1_000;
    fail = false;
    assert.deepEqual(await getCachedMe({ fetcher, now: () => clock, force: true }), { role: 'OFFICE_HEAD' });
    assert.equal(calls, 2);
  });

  it('a successful call is still cached for a minute (unchanged behaviour)', async () => {
    let calls = 0; let clock = 2_000_000;
    const fetcher = async () => { calls += 1; return { role: 'SUPER_ADMIN' }; };
    const opts = { fetcher, now: () => clock, force: true };
    await getCachedMe(opts);
    assert.equal(calls, 1);
    clock += 30_000;
    await getCachedMe({ fetcher, now: () => clock }); // no force: within the minute, the cache should be used
    assert.equal(calls, 1);
  });

  it('two callers racing while the first call is still in flight share the one request (no stampede)', async () => {
    let calls = 0; let clock = 3_000_000;
    let resolveFetch;
    const fetcher = () => { calls += 1; return new Promise((resolve) => { resolveFetch = resolve; }); };
    const first = getCachedMe({ fetcher, now: () => clock, force: true });
    const second = getCachedMe({ fetcher, now: () => clock });
    resolveFetch({ role: 'OFFICE_STAFF' });
    assert.deepEqual(await first, { role: 'OFFICE_STAFF' });
    assert.deepEqual(await second, { role: 'OFFICE_STAFF' });
    assert.equal(calls, 1);
  });
});

describe('wiring: shared /me reads only where the page needs account-access data (UAT-01 / UAT-09)', () => {
  it('SessionGuard and AppShell read the cached /me; ReportsPage uses its supplied role because staff Transaction Report access is no longer grant-gated', () => {
    assert.match(read('src/components/auth/SessionGuard.js'), /import \{ getCachedMe \} from '\.\.\/\.\.\/lib\/api\/account\.js';/);
    assert.match(read('src/components/auth/SessionGuard.js'), /getCachedMe\(\)\s*\n?\s*\.then/);
    assert.match(read('src/components/layout/AppShell.js'), /import \{ getCachedMe \} from '\.\.\/\.\.\/lib\/api\/account\.js';/);
    assert.match(read('src/components/layout/AppShell.js'), /getCachedMe\(\)\.then/);
    const reports = read('src/components/reports/ReportsPage.js');
    assert.doesNotMatch(reports, /getCachedMe/);
    assert.match(reports, /personalOnly=\{user\.role === ROLES\.OFFICE_STAFF\}/);
    // My account page shows the person's own live data, so it keeps asking directly, every time the page is visited.
    assert.match(read('src/app/account/page.js'), /getMe\(\)/);
  });

  it('AppShell does not swallow a failed /me in silence; ReportsPage has no /me request to fail', () => {
    const shell = read('src/components/layout/AppShell.js');
    assert.match(shell, /staffAccessError/);
    assert.match(shell, /setStaffAccessError\(me === null\)/);
    assert.match(shell, /staffAccessError \? \(\s*<ErrorBanner/);

    assert.doesNotMatch(read('src/components/reports/ReportsPage.js'), /getCachedMe|accessReadFailed/);
  });

  it('a failed read never hides an Office Staff member\'s already-confirmed menu items (AppShell keeps the last known access)', () => {
    const shell = read('src/components/layout/AppShell.js');
    // On failure the effect returns before touching staffAccess/activeStaffAccess, so the last confirmed value stands.
    assert.match(shell, /setStaffAccessError\(me === null\);\s*\n\s*if \(me === null\) return;\s*\n\s*const access = staffAccessFrom\(me\);/);
  });
});
