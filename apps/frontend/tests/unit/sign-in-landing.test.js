// Every successful CCCMS sign-in opens the Dashboard, for every role and every sign-in method.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ROLES, ROLE_LIST } from 'ccms-shared/roles';
import { DASHBOARD_PATH, LANDING_BY_ROLE, canOpenPage, landingForRole } from 'ccms-shared/nav';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('Dashboard is the landing page after sign-in', () => {
  it('every role lands on the authenticated Dashboard ("/"), and may open it', () => {
    assert.equal(DASHBOARD_PATH, '/');
    for (const role of [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF, ROLES.EXECUTIVE]) {
      assert.equal(landingForRole(role), DASHBOARD_PATH, role);
      assert.ok(canOpenPage(role, DASHBOARD_PATH), `${role} may open the Dashboard (no bounce back)`);
    }
    assert.deepEqual(Object.keys(LANDING_BY_ROLE).sort(), [...ROLE_LIST].sort());
    assert.ok(!Object.values(LANDING_BY_ROLE).some((p) => p === '/accounts' || p === '/campus'), 'no Accounts or Campus Home landing');
  });

  it('email and password sign-in opens the Dashboard, both after the form and for an existing session', () => {
    const login = read('src/app/login/page.js');
    assert.equal((login.match(/router\.push\(DASHBOARD_PATH\)/g) ?? []).length, 2);
    assert.doesNotMatch(login, /router\.push\('\/(accounts|campus)/);
  });

  it('Clerk sign-in (and "Check again" on the No access yet page) opens the Dashboard', () => {
    assert.match(read('src/app/login/clerk/[[...rest]]/page.js'), /if \(user\) router\.push\(DASHBOARD_PATH\);/);
    assert.match(read('src/app/access-pending/page.js'), /router\.push\(DASHBOARD_PATH\);/);
  });

  it('the Dashboard route picks the role view; signed out it is the public homepage; the old Campus Home address forwards to it', () => {
    const home = read('src/app/page.js');
    assert.match(home, /user\.role === ROLES\.OFFICE_HEAD \? <OfficeHeadDashboard user=\{user\} \/> : <DashboardAnalytics user=\{user\} \/>/);
    assert.match(home, /if \(mode === 'public'\) return <LandingHero \/>;/);
    assert.match(read('src/app/campus/page.js'), /router\.replace\('\/'\)/);
  });
});
