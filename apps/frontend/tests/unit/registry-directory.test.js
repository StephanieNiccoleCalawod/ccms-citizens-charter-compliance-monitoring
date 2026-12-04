import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listRegistryPeople, importRegistry } from '../../src/lib/api/registry.js';
import { buildDemoValidCsv, createDemoFetcher } from '../../src/lib/api/registry-demo.js';

test('administrator browsing uses a separate endpoint with optional filters and bounded page settings', async () => {
  let request;
  await listRegistryPeople({ q:' José ',program:'BSIT',page:2,pageSize:20 },async path=>{request=new URL(path,'http://test.local');return {items:[]};});
  assert.equal(request.pathname,'/api/operations/registry/people');
  assert.equal(request.searchParams.get('q'),'José');
  assert.equal(request.searchParams.get('program'),'BSIT');
  assert.equal(request.searchParams.get('page'),'2');
  assert.equal(request.searchParams.get('page_size'),'20');
  await listRegistryPeople({},async path=>{request=new URL(path,'http://test.local');return {items:[]};});
  assert.equal(request.searchParams.has('q'),false);
});

test('demo directory browses every page and filters before slicing', async () => {
  const fetcher=createDemoFetcher();
  await importRegistry(new File([buildDemoValidCsv(45)],'mock.csv'),{dryRun:false},fetcher);
  const first=await listRegistryPeople({pageSize:20},fetcher);
  const second=await listRegistryPeople({page:2,pageSize:20},fetcher);
  const third=await listRegistryPeople({page:3,pageSize:20},fetcher);
  assert.equal(first.total,45);
  assert.equal(new Set([...first.items,...second.items,...third.items].map(r=>r.student_number)).size,45);
  const filtered=await listRegistryPeople({program:'BSIT',pageSize:1},fetcher);
  assert.ok(filtered.total>1);
  assert.equal(filtered.items.length,1);
  assert.equal(filtered.items[0].program,'BSIT');
  assert.equal(first.items.some(r=>'email' in r),false);
});
