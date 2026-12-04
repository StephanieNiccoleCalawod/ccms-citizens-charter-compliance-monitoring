import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { createMemoryStore, createRateLimiter } from 'ccms-shared';
import { GET as directory } from '../src/app/api/registry/people/route.js';
import { GET as search } from '../src/app/api/registry/search/route.js';
import { setRegistrySearchLimiter } from '../src/modules/registry/lookup.js';
import { call, req, setupTestEnv, tokens } from './helpers.js';

let env;
before(async () => {
  env = await setupTestEnv();
  setRegistrySearchLimiter(createRateLimiter({ store: createMemoryStore() }));
  const importId = randomUUID();
  await env.ds.query('INSERT INTO registry_imports (import_id,rows,added,updated,unchanged) VALUES ($1,15,15,0,0)', [importId]);
  for (let i = 0; i < 15; i++) {
    await env.ds.query(`INSERT INTO registry_people (student_number,full_name,program,year_level,status,valid_until,email,last_import_id)
      VALUES ($1,$2,$3,1,'ENROLLED','2030-12-31','private@example.test',$4)`,
    [`MOCK-${String(i).padStart(3,'0')}`, i === 14 ? 'José Rare' : `Ana ${String(i).padStart(3,'0')}`, i === 14 ? 'RARE' : 'BSIT', importId]);
  }
});
after(async () => { setRegistrySearchLimiter(null); await env?.teardown(); });
const browse = (query = '', token = tokens.superAdmin) => call(directory, req('GET', `/registry/people${query}`, { token }));

describe('Super Admin registry directory', () => {
  it('requires authentication and refuses every non-admin role, even with a query', async () => {
    assert.equal((await call(directory, req('GET', '/registry/people'))).status, 401);
    for (const token of [tokens.officeHeadA, tokens.officeStaffA, tokens.executive]) {
      for (const q of ['', '?q=Ana']) assert.equal((await browse(q, token)).status, 403);
    }
  });
  it('browses without a query and paginates deterministically without exposing email', async () => {
    const first = await browse('?page_size=10');
    const second = await browse('?page_size=10&page=2');
    assert.equal(first.status, 200);
    assert.equal(first.body.total, 15);
    assert.equal(first.body.items.length, 10);
    assert.equal(second.body.items.length, 5);
    assert.equal(new Set([...first.body.items,...second.body.items].map(p=>p.student_number)).size, 15);
    assert.match(first.headers.get('cache-control'), /no-store/);
    assert.equal(JSON.stringify(first.body).includes('private@'), false);
    assert.deepEqual((await browse('?page_size=10')).body, first.body);
    assert.equal((await browse('?page=20')).body.total, 15);
  });
  it('filters programs before pagination and matches partial names without case or accents', async () => {
    const program = await browse('?program=RARE&page_size=1');
    assert.equal(program.body.total, 1);
    assert.equal(program.body.items[0].program, 'RARE');
    assert.equal((await browse('?q=JOSE')).body.total, 1);
    assert.equal((await browse('?q=Ana&program=RARE')).body.total, 0);
    assert.equal((await browse('?q=MOCK-014')).body.total, 1);
    assert.equal((await browse('?q=%25%25%25')).body.total, 0);
  });
  it('validates bounds and repeated/unknown parameters', async () => {
    for (const q of ['?page=0','?page=1.5','?page_size=101','?page_size=-1','?status=OTHER','?q=a&q=b','?email=1', '?program=%27']) {
      assert.equal((await browse(q)).status, 400, q);
    }
  });
  it('keeps office operators search-only and records count-only browsing audits', async () => {
    for (const token of [tokens.officeStaffA,tokens.officeHeadA]) {
      assert.equal((await call(search, req('GET','/registry/search?q=Ana',{token}))).status, 200);
      assert.equal((await call(search, req('GET','/registry/search',{token}))).status, 400);
    }
    const {body} = await browse('?q=JOSE');
    const rows = await env.ds.query("SELECT payload FROM audit_outbox WHERE payload->>'action'='REGISTRY_DIRECTORY_VIEWED' ORDER BY created_at DESC LIMIT 1");
    assert.deepEqual(rows[0].payload.after_value, {result_count:body.items.length,page:1});
    assert.doesNotMatch(JSON.stringify(rows[0]), /José|JOSE|private@/);
  });
});
