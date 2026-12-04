import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { clearCatalogueCache, getCachedOffices, getCachedServices } from '../../src/lib/api/catalogue.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('getCachedOffices & getCachedServices (UAT-09)', () => {
  it('deduplicates concurrent in-flight calls and reuses the 60s cache on subsequent reads', async () => {
    clearCatalogueCache();
    let officeCalls = 0;
    let serviceCalls = 0;
    let clock = 1_000_000;
    const officeFetcher = async () => {
      officeCalls += 1;
      return { items: [{ office_id: 'o1', office_name: 'Registrar' }], total: 1 };
    };
    const serviceFetcher = async () => {
      serviceCalls += 1;
      return { items: [{ service_id: 's1', service_name: 'Clearance' }], total: 1 };
    };

    const [o1, o2] = await Promise.all([
      getCachedOffices({ fetcher: officeFetcher, now: () => clock, key: 'u1' }),
      getCachedOffices({ fetcher: officeFetcher, now: () => clock, key: 'u1' }),
    ]);
    const [s1, s2] = await Promise.all([
      getCachedServices({ fetcher: serviceFetcher, now: () => clock, key: 'u1' }),
      getCachedServices({ fetcher: serviceFetcher, now: () => clock, key: 'u1' }),
    ]);

    assert.equal(officeCalls, 1);
    assert.equal(serviceCalls, 1);
    assert.deepEqual(o1, [{ office_id: 'o1', office_name: 'Registrar' }]);
    assert.deepEqual(o2, o1);
    assert.notEqual(o1, o2, 'each caller receives a fresh shallow copy so mutations cannot corrupt the cache');
    assert.deepEqual(s1, [{ service_id: 's1', service_name: 'Clearance' }]);
    assert.deepEqual(s2, s1);

    clock += 30_000;
    await getCachedOffices({ fetcher: officeFetcher, now: () => clock, key: 'u1' });
    await getCachedServices({ fetcher: serviceFetcher, now: () => clock, key: 'u1' });
    assert.equal(officeCalls, 1);
    assert.equal(serviceCalls, 1);

    clock += 31_000;
    await getCachedOffices({ fetcher: officeFetcher, now: () => clock, key: 'u1' });
    await getCachedServices({ fetcher: serviceFetcher, now: () => clock, key: 'u1' });
    assert.equal(officeCalls, 2);
    assert.equal(serviceCalls, 2);
  });

  it('never caches failed fetches and rethrows the original error so callers still handle 403/network errors', async () => {
    clearCatalogueCache();
    let clock = 2_000_000;
    let calls = 0;
    const failingFetcher = async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('Forbidden'), { status: 403 });
      return { items: [{ service_id: 's2', service_name: 'Transcript' }], total: 1 };
    };

    await assert.rejects(
      getCachedServices({ fetcher: failingFetcher, now: () => clock, key: 'u2' }),
      (err) => err.status === 403 && err.message === 'Forbidden',
    );
    assert.equal(calls, 1);

    clock += 1_000;
    const recovered = await getCachedServices({ fetcher: failingFetcher, now: () => clock, key: 'u2' });
    assert.equal(calls, 2);
    assert.deepEqual(recovered, [{ service_id: 's2', service_name: 'Transcript' }]);
  });

  it('clearCatalogueCache() invalidates both caches immediately, and distinct viewer keys stay isolated', async () => {
    clearCatalogueCache();
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return { items: [{ office_id: `o-${calls}` }], total: 1 };
    };
    const first = await getCachedOffices({ fetcher, now: () => 5_000_000, key: 'head-a' });
    const otherUser = await getCachedOffices({ fetcher, now: () => 5_000_100, key: 'admin-b' });
    assert.equal(calls, 2);
    assert.notDeepEqual(first, otherUser);

    clearCatalogueCache();
    await getCachedOffices({ fetcher, now: () => 5_000_200, key: 'admin-b' });
    assert.equal(calls, 3);
  });
});

describe('wiring: shared catalogue caching and above-the-fold priority (UAT-09)', () => {
  it('listSelectableServices, DashboardAnalytics, OfficeHeadDashboard, Transactions, ReportsPage, and ServiceDetailReport use the shared catalogue caches', () => {
    assert.match(read('src/lib/api/transactions.js'), /if \(fetcher === apiFetch\) return getCachedServices\(\);/);
    assert.match(read('src/components/dashboard/DashboardAnalytics.js'), /getCachedOffices\(\),\s*getCachedServices\(\)/);
    assert.match(read('src/components/dashboard/office-head/OfficeHeadDashboard.js'), /getCachedOffices\(\),\s*getCachedServices\(\)/);
    assert.match(read('src/app/transactions/page.js'), /getCachedOffices\(\)/);
    assert.match(read('src/components/reports/ReportsPage.js'), /getCachedOffices\(\)/);
    assert.match(read('src/components/reports/ServiceDetailReport.js'), /getCachedServices\(\)/);
  });

  it('offices and services mutation screens invalidate the shared catalogue cache after writes', () => {
    assert.match(read('src/app/offices/page.js'), /clearCatalogueCache\(\)/);
    assert.match(read('src/app/services/page.js'), /clearCatalogueCache\(\)/);
    assert.match(read('src/app/services/[id]/page.js'), /clearCatalogueCache\(\)/);
  });

  it('OfficeHeadDashboard loads above-the-fold figures first and defers hidden-tab queries until readyForSecondary', () => {
    const ohd = read('src/components/dashboard/office-head/OfficeHeadDashboard.js');
    assert.match(ohd, /const readyForSecondary = Boolean\(overview\);/);
    assert.equal([...ohd.matchAll(/if \(!scope\.ok \|\| !readyForSecondary\) return undefined;/g)].length, 4);
    for (const deferred of ["groupBy: 'staff'", 'fetchAllPages(ACCOUNTS_API, apiFetch)', 'getOfficePendingTransactions(', 'getComplaintSummary(']) {
      assert.ok(ohd.includes(deferred), deferred);
    }
  });
});
