import { parseSmsCatalogue } from '../src/lib/calendar/sms-terms-client.js';
import { reconcileSmsTerms } from '../src/lib/calendar/sms-reconciliation.js';
export const catalogueFixture=(data,revision=1,watermark='2026-12-04T00:00:00.000Z')=>parseSmsCatalogue({statusCode:200,count:data.length,total_count:data.length,revision,watermark,data});
export const termFixture=(term_code='2026-1S',start_date='2026-08-17',end_date='2026-12-22',extra={})=>({term_code,start_date,end_date,status:'ACTIVE',academic_year:'2026-2027',...extra});
// Historical contract dates are explicit test data, never a runtime fallback.
export async function seedVerifiedFmsTerm(ds) {
  return reconcileSmsTerms(ds,catalogueFixture([termFixture()]));
}
