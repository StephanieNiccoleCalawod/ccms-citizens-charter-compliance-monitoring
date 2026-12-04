// Reports-module plan: the staff submission window (Opens at / Closes at per office) on a real database.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, afterEach, before, describe, it } from 'node:test';
import { GET as windowRoute, PUT as putWindowRoute } from '../src/app/api/reports/submission-window/route.js';
import { fetchOfficeIds, setOfficeIdsProvider } from '../src/modules/reports/names.js';
import { OFFICE_A, OFFICE_B, call, req, setupTestEnv, tokens } from './helpers.js';

let env;
before(async () => { env = await setupTestEnv(); });
after(async () => {
  setOfficeIdsProvider(null);
  await env?.teardown();
});
afterEach(() => {
  setOfficeIdsProvider(null);
});

const getWindow = (token, officeId) => call(windowRoute, req('GET', `/reports/submission-window?office_id=${officeId}`, { token }));
const getWholeWindow = (token, extra = '') => call(windowRoute, req('GET', `/reports/submission-window?whole_office=true${extra}`, { token }));
const putWindow = (token, body) => call(putWindowRoute, req('PUT', '/reports/submission-window', { token, body }));

describe('submission window: who may read and write', () => {
  it('an unconfigured office reads as a fully-open-ended, version-0 window (Publish stays disabled with a reason)', async () => {
    const res = await getWindow(tokens.officeHeadA, OFFICE_A);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { office_id: OFFICE_A, opens_at: null, closes_at: null, version: 0 });
  });

  it('Super Admin sets any office; an Office Head only their own', async () => {
    const forOwn = await putWindow(tokens.officeHeadA, { officeId: OFFICE_A, opensAt: '2026-01-01T00:00:00Z', closesAt: '2026-01-02T00:00:00Z', version: 0 });
    assert.equal(forOwn.status, 200);
    assert.equal(forOwn.body.version, 1);
    const forOther = await putWindow(tokens.officeHeadA, { officeId: OFFICE_B, opensAt: '2026-01-01T00:00:00Z', closesAt: '2026-01-02T00:00:00Z' });
    assert.equal(forOther.status, 403, 'an Office Head never edits another office\'s window');
    const asAdmin = await putWindow(tokens.superAdmin, { officeId: OFFICE_B, opensAt: '2026-02-01T00:00:00Z', closesAt: '2026-02-02T00:00:00Z' });
    assert.equal(asAdmin.status, 200, 'Super Admin edits any office');
  });

  it('Office Staff never writes, even for their own office', async () => {
    assert.equal((await putWindow(tokens.officeStaffA, { officeId: OFFICE_A, opensAt: '2026-01-01T00:00:00Z', closesAt: '2026-01-02T00:00:00Z' })).status, 403);
  });

  it('Office Staff may still read their own office\'s window (never another office\'s)', async () => {
    assert.equal((await getWindow(tokens.officeStaffA, OFFICE_A)).status, 200);
    assert.equal((await getWindow(tokens.officeStaffA, OFFICE_B)).status, 403);
  });
});

describe('submission window: validation', () => {
  it('requires both opening and closing times', async () => {
    const onlyOpen = await putWindow(tokens.superAdmin, { officeId: OFFICE_A, opensAt: '2026-03-01T00:00:00Z' });
    const onlyClose = await putWindow(tokens.superAdmin, { officeId: OFFICE_A, closesAt: '2026-03-02T00:00:00Z' });
    assert.equal(onlyOpen.status, 400);
    assert.equal(onlyClose.status, 400);
  });

  it('closing time must be after opening time', async () => {
    const bad = await putWindow(tokens.superAdmin, { officeId: OFFICE_A, opensAt: '2026-03-02T00:00:00Z', closesAt: '2026-03-01T00:00:00Z' });
    assert.equal(bad.status, 400);
  });

  it('a stale version is a 409, and changes nothing', async () => {
    // A brand-new office id, not OFFICE_A/OFFICE_B - both already touched by earlier tests in this file, so
    // starting from a known version 0 here keeps this test self-contained.
    const office = randomUUID();
    const saved = await putWindow(tokens.superAdmin, { officeId: office, opensAt: '2026-04-01T00:00:00Z', closesAt: '2026-04-02T00:00:00Z' });
    const before = saved.body;
    assert.equal(before.version, 1);
    const stale = await putWindow(tokens.superAdmin, { officeId: office, opensAt: '2026-05-01T00:00:00Z', closesAt: '2026-05-02T00:00:00Z', version: 0 });
    assert.equal(stale.status, 409);
    const after = await getWindow(tokens.superAdmin, office);
    assert.deepEqual(after.body, before, 'the stale write changed nothing');
  });
});

describe('submission window: Whole Office (Super Admin)', () => {
  it('GET ?whole_office=true is Super Admin only and rejects combining office_id', async () => {
    const w1 = randomUUID();
    const w2 = randomUUID();
    setOfficeIdsProvider(async () => [w1, w2]);

    assert.equal((await getWholeWindow(tokens.officeHeadA)).status, 403);
    assert.equal((await getWholeWindow(tokens.officeStaffA)).status, 403);
    assert.equal((await getWholeWindow(tokens.executive)).status, 403);
    assert.equal((await getWholeWindow(tokens.superAdmin, `&office_id=${w1}`)).status, 400);
  });

  it('PUT { wholeOffice: true } enforces Super Admin only and validates dates and mutual exclusion', async () => {
    const w1 = randomUUID();
    const w2 = randomUUID();
    setOfficeIdsProvider(async () => [w1, w2]);

    assert.equal((await putWindow(tokens.officeHeadA, { wholeOffice: true, opensAt: '2026-06-01T00:00:00Z', closesAt: '2026-06-02T00:00:00Z' })).status, 403);
    assert.equal((await putWindow(tokens.officeStaffA, { wholeOffice: true, opensAt: '2026-06-01T00:00:00Z', closesAt: '2026-06-02T00:00:00Z' })).status, 403);
    assert.equal((await putWindow(tokens.executive, { wholeOffice: true, opensAt: '2026-06-01T00:00:00Z', closesAt: '2026-06-02T00:00:00Z' })).status, 403);

    const mixed = await putWindow(tokens.superAdmin, { wholeOffice: true, officeId: w1, opensAt: '2026-06-01T00:00:00Z', closesAt: '2026-06-02T00:00:00Z' });
    assert.equal(mixed.status, 400);

    const badOrder = await putWindow(tokens.superAdmin, { wholeOffice: true, opensAt: '2026-06-02T00:00:00Z', closesAt: '2026-06-01T00:00:00Z' });
    assert.equal(badOrder.status, 400);
  });

  it('GET ?whole_office=true returns blank when offices differ and prefills only when all match; PUT replaces all offices atomically', async () => {
    const w1 = randomUUID();
    const w2 = randomUUID();
    const w3 = randomUUID();
    setOfficeIdsProvider(async () => [w1, w2, w3]);

    // w1 has a schedule, w2 has a different schedule, w3 has none yet -> non-uniform (blank)
    assert.equal((await putWindow(tokens.superAdmin, { officeId: w1, opensAt: '2026-07-01T00:00:00Z', closesAt: '2026-07-02T00:00:00Z' })).status, 200);
    assert.equal((await putWindow(tokens.superAdmin, { officeId: w2, opensAt: '2026-07-03T00:00:00Z', closesAt: '2026-07-04T00:00:00Z' })).status, 200);

    const diffRead = await getWholeWindow(tokens.superAdmin);
    assert.equal(diffRead.status, 200);
    assert.deepEqual(diffRead.body, {
      whole_office: true,
      opens_at: null,
      closes_at: null,
      uniform: false,
      office_count: 3,
    });

    // Apply Whole Office -> updates existing rows (bumping version 1 -> 2) and inserts w3 (version 1)
    const savedAll = await putWindow(tokens.superAdmin, {
      wholeOffice: true,
      opensAt: '2026-08-01T01:00:00.000Z',
      closesAt: '2026-08-10T09:00:00.000Z',
    });
    assert.equal(savedAll.status, 200);
    assert.equal(savedAll.body.whole_office, true);
    assert.equal(savedAll.body.updated_count, 3);

    const w1After = await getWindow(tokens.superAdmin, w1);
    const w2After = await getWindow(tokens.superAdmin, w2);
    const w3After = await getWindow(tokens.superAdmin, w3);
    assert.equal(w1After.body.version, 2);
    assert.equal(w2After.body.version, 2);
    assert.equal(w3After.body.version, 1);
    assert.equal(w1After.body.opens_at, '2026-08-01T01:00:00.000Z');
    assert.equal(w2After.body.closes_at, '2026-08-10T09:00:00.000Z');
    assert.equal(w3After.body.opens_at, '2026-08-01T01:00:00.000Z');

    const uniformRead = await getWholeWindow(tokens.superAdmin);
    assert.equal(uniformRead.status, 200);
    assert.deepEqual(uniformRead.body, {
      whole_office: true,
      opens_at: '2026-08-01T01:00:00.000Z',
      closes_at: '2026-08-10T09:00:00.000Z',
      uniform: true,
      office_count: 3,
    });
  });

  it('Whole Office update rolls back atomically when one office fails inside the database', async () => {
    const firstOffice = randomUUID();
    const failingOffice = randomUUID();
    setOfficeIdsProvider(async () => [firstOffice, failingOffice]);

    const initial = await putWindow(tokens.superAdmin, {
      officeId: firstOffice,
      opensAt: '2026-09-01T00:00:00.000Z',
      closesAt: '2026-09-02T00:00:00.000Z',
    });
    assert.equal(initial.status, 200);

    await env.ds.query(`
      CREATE OR REPLACE FUNCTION test_fail_second_window() RETURNS trigger AS $$
      BEGIN
        IF NEW.office_id = '${failingOffice}'::uuid THEN
          RAISE EXCEPTION 'simulated failure on second office';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER submission_windows_fail_test
      BEFORE INSERT OR UPDATE ON submission_windows
      FOR EACH ROW EXECUTE FUNCTION test_fail_second_window();
    `);

    try {
      const failed = await putWindow(tokens.superAdmin, {
        wholeOffice: true,
        opensAt: '2026-10-01T00:00:00.000Z',
        closesAt: '2026-10-05T00:00:00.000Z',
      });
      assert.equal(failed.status, 500);

      const firstAfter = await getWindow(tokens.superAdmin, firstOffice);
      const secondAfter = await getWindow(tokens.superAdmin, failingOffice);
      assert.deepEqual(firstAfter.body, initial.body, 'first office must remain unchanged after rollback');
      assert.deepEqual(secondAfter.body, {
        office_id: failingOffice,
        opens_at: null,
        closes_at: null,
        version: 0,
      });
    } finally {
      await env.ds.query('DROP TRIGGER IF EXISTS submission_windows_fail_test ON submission_windows');
      await env.ds.query('DROP FUNCTION IF EXISTS test_fail_second_window()');
    }
  });

  it('fetchOfficeIds fails closed without CORE_URL or on Core 500, and forwards caller authorization', async () => {
    await assert.rejects(
      fetchOfficeIds({ authorization: 'Bearer tok', env: {} }),
      (e) => e.status === 503 && e.code === 'CORE_UNAVAILABLE',
    );
    await assert.rejects(
      fetchOfficeIds({
        authorization: 'Bearer tok',
        env: { CORE_URL: 'http://core.example' },
        fetchImpl: async () => ({ ok: false, status: 500 }),
      }),
      (e) => e.status === 503 && e.code === 'CORE_UNAVAILABLE',
    );
    const seen = [];
    const ids = await fetchOfficeIds({
      authorization: 'Bearer admin-tok',
      env: { CORE_URL: 'http://core.example' },
      fetchImpl: async (url, init) => {
        seen.push([url, init.headers.authorization]);
        return {
          ok: true,
          json: async () => ({ items: [{ office_id: OFFICE_B.toUpperCase() }, { office_id: OFFICE_A }, { office_id: OFFICE_A }] }),
        };
      },
    });
    assert.deepEqual(seen, [['http://core.example/api/offices', 'Bearer admin-tok']]);
    assert.deepEqual(ids, [OFFICE_A, OFFICE_B].sort());
  });
});
