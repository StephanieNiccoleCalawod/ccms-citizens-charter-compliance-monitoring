// Browser -> real route handlers -> isolated PostgreSQL. Identity/notification responses are local stubs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { setupTestEnv, tokens, req } from '../apps/operations-service/test/helpers.js';
import { GET as people } from '../apps/operations-service/src/app/api/registry/people/route.js';
import { GET as summary } from '../apps/operations-service/src/app/api/registry/summary/route.js';
import { GET as imports } from '../apps/operations-service/src/app/api/registry/imports/route.js';
const require=createRequire(new URL('../apps/frontend/package.json',import.meta.url));
const {chromium}=require('playwright');
if (!process.env.TEST_PG_URL || new URL(process.env.TEST_PG_URL).hostname!=='127.0.0.1') throw Error('Local test database required');
const env=await setupTestEnv();
const importId=randomUUID();
await env.ds.query('INSERT INTO registry_imports(import_id,rows,added,updated,unchanged) VALUES($1,125,125,0,0)',[importId]);
await env.ds.query(`INSERT INTO registry_people(student_number,full_name,program,year_level,status,valid_until,last_import_id)
  SELECT 'MOCK-'||lpad(n::text,3,'0'), CASE WHEN n>120 THEN 'Rare Mock '||n ELSE 'John Mock '||lpad(n::text,3,'0') END,
         CASE WHEN n>120 THEN 'BSBA-HRM' ELSE 'BSIT' END,1,'ENROLLED','2030-12-31',$1 FROM generate_series(1,125) n`,[importId]);
const browser=await chromium.launch({headless:true});
const base='http://127.0.0.1:3310';
const evidence=process.argv[2];
try {
  for (const role of ['superAdmin','officeHeadA','officeStaffA']) {
    const context=await browser.newContext({viewport:{width:1400,height:1000}});
    await context.addCookies([{name:'ccms_signed_in',value:'1',url:base}]);
    const page=await context.newPage();
    const calls=[]; const errors=[]; const unhandled=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/api/**',async route=>{
      const url=new URL(route.request().url()); const path=url.pathname;
      const json=body=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
      if(path==='/api/identity/auth/refresh')return json({access_token:tokens[role],expires_in:900});
      if(path==='/api/identity/me')return json({account:{account_id:'local-test'},what_i_can_do:[],session_policy:{enforced:false},access:{}});
      if(path==='/api/logs/analytics/notifications'||path==='/api/operations/notifications')return json({items:[],read_keys:[],deleted_keys:[]});
      const handler=path==='/api/operations/registry/people'?people:path==='/api/operations/registry/summary'?summary:path==='/api/operations/registry/imports'?imports:null;
      if(handler){
        calls.push(path+url.search);
        const response=await handler(req('GET',path.replace('/api/operations','')+url.search,{token:tokens[role]}));
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
      }
      unhandled.push(path); return route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({error:{message:'Unstubbed local API'}})});
    });
    await page.goto(base+'/registry');
    if(role!=='superAdmin') {
      await page.getByText('Your role does not have access to this page.',{exact:true}).waitFor({timeout:15000});
      assert.equal(calls.length,0,role+' must not load registry data');
    } else {
      await page.getByRole('tab',{name:'Individual Student / Alumni Directory'}).click();
      await page.getByTestId('pagination-range').getByText('1–50 of 125',{exact:true}).waitFor();
      assert.equal(new URL('http://test'+calls.find(path=>path.includes('/people'))).searchParams.has('q'),false);
      await page.getByRole('button',{name:'Next page',exact:true}).click();
      await page.getByTestId('pagination-range').getByText('51–100 of 125',{exact:true}).waitFor();
      await page.getByTestId('registry-directory-search').fill('Rare');
      await page.getByTestId('pagination-range').getByText('1–5 of 5',{exact:true}).waitFor();
      await page.getByTestId('registry-directory-search').fill('');
      await page.getByTestId('pagination-range').getByText('1–50 of 125',{exact:true}).waitFor();
      await page.getByRole('tab',{name:/Program Summary/}).click();
      await page.getByRole('button',{name:/Click to inspect BSBA-HRM roster/}).click();
      await page.getByTestId('pagination-range').getByText('1–5 of 5',{exact:true}).waitFor();
      assert.ok(calls.some(path=>path.includes('program=BSBA-HRM')));
      await fs.mkdir(evidence,{recursive:true});
      await page.screenshot({path:evidence+'/super-admin-program-directory.png',fullPage:true});
      await page.setViewportSize({width:390,height:844});
      await page.screenshot({path:evidence+'/super-admin-directory-mobile.png',fullPage:true});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false,'No page-level horizontal overflow');
    }
    assert.deepEqual(errors,[],role+' browser errors');
    assert.deepEqual(unhandled,[],role+' unhandled API calls');
    console.log(JSON.stringify({role,status:'PASS',registry_requests:calls.length}));
    await context.close();
  }
} finally {await browser.close();await env.teardown();}
