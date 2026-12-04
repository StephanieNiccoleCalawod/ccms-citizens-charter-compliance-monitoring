import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { fetchSmsTerms, readSmsDate, readTermsForScreen, validateSmsCatalogue } from '../src/lib/calendar/sms-terms-client.js';

// What the ACMS code sends: { statusCode, count, data: [term] }. Mocked answers only: no network, no database.
const env = { SMS_URL: 'https://acms.example/some/path', SMS_SERVICE_TOKEN: 'acms-test-key', SMS_TERMS_ENABLED: 'true' };
const term = (over = {}) => ({
  id: '8f1c0d3e-0000-4000-8000-000000000001', term_code: '2026-1S', academic_year: '2026-2027', semester_number: 1, semester_label: '1ST_SEMESTER',
  display_label: 'A.Y. 2026-2027 First Semester', start_date: '2026-09-01', midterm_date: null, end_date: '2027-01-31',
  submission_window_start: null, submission_window_end: null, status: 'ACTIVE', created_at: '2026-10-16T09:00:00.000Z', updated_at: '2026-12-04T08:19:14.020Z', ...over,
});
const envelope = (data, extra = {}) => ({ statusCode: 200, count: data.length, data, ...extra });
const reply = (body, status = 200) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const code = (fn) => { try { fn(); return null; } catch (error) { return error.code; } };

describe('ACMS terms: a valid answer', () => {
  it('returns the terms as ACMS sent them (2026-1S is September 1, 2026 to January 31, 2027)', async () => {
    const result = await fetchSmsTerms({ env, fetchImpl: reply(envelope([term()])) });
    assert.equal(result.skipped, false);
    assert.deepEqual(result.terms, [{
      termCode: '2026-1S', academicYear: '2026-2027', semesterNumber: 1, semesterLabel: '1ST_SEMESTER',
      displayLabel: 'A.Y. 2026-2027 First Semester', startDate: '2026-09-01', endDate: '2027-01-31', status: 'ACTIVE',
    }]);
  });

  it('a real empty catalogue is valid and is not a failure', async () => {
    const result = await fetchSmsTerms({ env, fetchImpl: reply(envelope([])) });
    assert.deepEqual(result, { skipped: false, terms: [] });
  });

  it('reads a status in any letter case and keeps one canonical form', () => {
    assert.equal(validateSmsCatalogue(envelope([term({ status: 'Upcoming' })]))[0].status, 'UPCOMING');
  });

  it('does not read a removal into a term that is missing from the answer', async () => {
    const first = await fetchSmsTerms({ env, fetchImpl: reply(envelope([term(), term({ term_code: '2026-2S', start_date: '2027-02-01', end_date: '2027-06-05', status: 'UPCOMING' })])) });
    const second = await fetchSmsTerms({ env, fetchImpl: reply(envelope([term()])) });
    assert.equal(first.terms.length, 2);
    assert.deepEqual(Object.keys(second), ['skipped', 'terms'], 'the answer carries no removal list or flag');
  });
});

describe('ACMS terms: dates', () => {
  it('a plain date must be a real calendar date', () => {
    assert.equal(readSmsDate('2026-09-01'), '2026-09-01');
    assert.equal(readSmsDate('2026-02-30'), undefined);
    assert.equal(readSmsDate('2026-13-01'), undefined);
    assert.equal(readSmsDate('09/01/2026'), undefined);
    assert.equal(readSmsDate(20260901), undefined);
    assert.equal(readSmsDate(null), null);
    assert.equal(readSmsDate(''), null);
  });

  it('a timestamp is read in Manila time, not cut at ten characters', () => {
    assert.equal(readSmsDate('2026-08-31T16:00:00.000Z'), '2026-09-01', 'a DATE from a server on Manila time');
    assert.equal(readSmsDate('2026-09-01T00:00:00.000Z'), '2026-09-01', 'a DATE from a server on UTC');
    assert.equal(readSmsDate('2027-01-31T00:00:00+08:00'), '2027-01-31');
    assert.equal(readSmsDate('2026-09-01Tnonsense'), undefined);
  });

  it('refuses an impossible date, and a term that starts after it ends', () => {
    assert.equal(code(() => validateSmsCatalogue(envelope([term({ start_date: '2026-02-30' })]))), 'INVALID_RESPONSE');
    assert.equal(code(() => validateSmsCatalogue(envelope([term({ start_date: '2027-02-01', end_date: '2027-01-31' })]))), 'INVALID_RESPONSE');
  });

  it('a term with no dates yet (an UPCOMING one) is allowed and keeps null dates', () => {
    const [kept] = validateSmsCatalogue(envelope([term({ status: 'UPCOMING', start_date: null, end_date: null })]));
    assert.deepEqual([kept.startDate, kept.endDate], [null, null]);
  });
});

describe('ACMS terms: refused answers', () => {
  it('an unexpected shape is invalid, never an empty catalogue', () => {
    for (const body of [null, 'x', 7, {}, { data: 'x' }, { data: {} }, { terms: [] }]) {
      assert.equal(code(() => validateSmsCatalogue(body)), 'INVALID_RESPONSE', JSON.stringify(body));
    }
  });

  it('a statusCode other than 200 inside the answer is invalid', () => {
    assert.equal(code(() => validateSmsCatalogue(envelope([term()], { statusCode: 500 }))), 'INVALID_RESPONSE');
  });

  it('a count that is not the number of terms is an incomplete answer', () => {
    assert.equal(code(() => validateSmsCatalogue({ statusCode: 200, count: 2, data: [term()] })), 'INCOMPLETE_RESPONSE');
    assert.equal(code(() => validateSmsCatalogue({ statusCode: 200, count: '1', data: [term()] })), 'INCOMPLETE_RESPONSE');
  });

  it('a status ACMS does not define is refused and is never read as ACTIVE', () => {
    for (const status of ['REMOVED', 'DELETED', 'active ', '', null, undefined, 1]) {
      assert.equal(code(() => validateSmsCatalogue(envelope([term({ status })]))), status === 'active ' ? null : 'INVALID_RESPONSE', String(status));
    }
  });

  it('a term with no code, a bad semester number, or that is not an object is refused', () => {
    assert.equal(code(() => validateSmsCatalogue(envelope([term({ term_code: '  ' })]))), 'INVALID_RESPONSE');
    assert.equal(code(() => validateSmsCatalogue(envelope([term({ semester_number: 4 })]))), 'INVALID_RESPONSE');
    assert.equal(code(() => validateSmsCatalogue(envelope(['2026-1S']))), 'INVALID_RESPONSE');
  });

  it('the same term code twice is refused, also in another letter case or by its alias (MY is MIDYEAR)', () => {
    assert.equal(code(() => validateSmsCatalogue(envelope([term(), term({ start_date: '2027-02-01', end_date: '2027-05-30' })]))), 'INVALID_RESPONSE');
    assert.equal(code(() => validateSmsCatalogue(envelope([term({ term_code: '2026-1s' }), term()]))), 'INVALID_RESPONSE');
    const midyear = { semester_number: 3, status: 'UPCOMING', start_date: '2027-06-01', end_date: '2027-07-31' };
    assert.equal(code(() => validateSmsCatalogue(envelope([term({ term_code: '2026-MY', ...midyear }), term({ term_code: '2026-MIDYEAR', ...midyear })]))), 'INVALID_RESPONSE');
  });

  it('two ACTIVE terms that overlap are refused; a CLOSED or UPCOMING one that overlaps is not judged', () => {
    const second = { term_code: '2026-2S', start_date: '2027-01-15', end_date: '2027-06-05' };
    assert.equal(code(() => validateSmsCatalogue(envelope([term(), term({ ...second, status: 'ACTIVE' })]))), 'INVALID_RESPONSE');
    assert.equal(code(() => validateSmsCatalogue(envelope([term(), term({ ...second, status: 'UPCOMING' })]))), null);
    assert.equal(code(() => validateSmsCatalogue(envelope([term(), term({ ...second, start_date: '2027-02-01', status: 'ACTIVE' })]))), null, 'back to back, no overlap');
  });
});

describe('ACMS terms: failures are classified safely', () => {
  const failure = (fetchImpl) => fetchSmsTerms({ env, fetchImpl }).then(() => null, (error) => error);

  it('401 is KEY_REJECTED, 403 is FORBIDDEN, other failed statuses are SERVICE_ERROR', async () => {
    assert.equal((await failure(reply('', 401))).code, 'KEY_REJECTED');
    assert.equal((await failure(reply('', 403))).code, 'FORBIDDEN');
    for (const status of [404, 500, 502, 503]) assert.equal((await failure(reply('', status))).code, 'SERVICE_ERROR', String(status));
  });

  it('bad JSON is INVALID_RESPONSE and a timeout is TIMEOUT', async () => {
    assert.equal((await failure(reply('<html>oops</html>'))).code, 'INVALID_RESPONSE');
    const slow = async () => { throw Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' }); };
    assert.equal((await failure(slow)).code, 'TIMEOUT');
  });

  it('no error text carries the key, a header or anything the service sent', async () => {
    const body = JSON.stringify({ message: 'internal secret detail', token: 'acms-test-key' });
    for (const status of [401, 403, 500]) assert.equal(/secret|acms-test-key/.test((await failure(reply(body, status))).message), false);
    const bad = await failure(reply(envelope([term({ status: 'secret-status' })])));
    assert.equal(/secret|acms-test-key/.test(bad.message), false);
  });

  it('the screen says KEY_REJECTED for 401 and 403, and UNAVAILABLE for everything else, never an empty OK', async () => {
    for (const status of [401, 403]) assert.equal((await readTermsForScreen({ env, fetchImpl: reply('', status) })).state, 'KEY_REJECTED');
    for (const fetchImpl of [reply('', 500), reply('{}'), reply({ statusCode: 200, count: 5, data: [] }), async () => { throw new Error('ENOTFOUND secret-host'); }]) {
      assert.deepEqual(await readTermsForScreen({ env, fetchImpl }), { enabled: true, state: 'UNAVAILABLE', items: [] });
    }
  });

  it('off or not configured makes no request at all', async () => {
    const never = async () => assert.fail('must not call');
    assert.equal((await fetchSmsTerms({ env: { ...env, SMS_TERMS_ENABLED: 'false' }, fetchImpl: never })).skipped, true);
    assert.equal((await fetchSmsTerms({ env: { SMS_TERMS_ENABLED: 'true', SMS_URL: 'https://acms.example' }, fetchImpl: never })).skipped, true);
    assert.equal((await fetchSmsTerms({ env: { SMS_TERMS_ENABLED: 'true', SMS_SERVICE_TOKEN: 'k' }, fetchImpl: never })).skipped, true);
  });

  it('sends the key as a Bearer header to {origin}/api/v1/terms and nothing else', async () => {
    let seen;
    await fetchSmsTerms({ env, fetchImpl: async (url, init) => { seen = { url, init }; return new Response(JSON.stringify(envelope([]))); } });
    assert.equal(seen.url, 'https://acms.example/api/v1/terms');
    assert.deepEqual(Object.keys(seen.init.headers), ['authorization']);
    assert.equal(seen.init.headers.authorization, 'Bearer acms-test-key');
  });
});
