import { SYSTEM_ACTOR } from './holiday-import.js';
import { fetchSmsCatalogue, stateForError, termsEnabled } from './sms-terms-client.js';
import { reconcileSmsTerms } from './sms-reconciliation.js';

export async function importSmsTerms(dataSource,{env=process.env,fetchImpl=fetch,actor=SYSTEM_ACTOR}={}) {
  if (!termsEnabled(env)) return {skipped:true,reason:'SMS_TERMS_ENABLED is not true'};
  if (env.VERCEL_ENV === 'preview') return {skipped:true,reason:'Preview does not reconcile live SMS data'};
  try {
    const fetched=await fetchSmsCatalogue({env,fetchImpl});
    if(fetched.skipped) return {skipped:false,state:'NOT_CONFIGURED'};
    return {skipped:false,...await reconcileSmsTerms(dataSource,fetched,{actor,sourceRef:new URL(env.SMS_URL||env.AUDIT_URL).origin+'/api/v1/terms'})};
  } catch(error) {
    const code=error?.code??error?.driverError?.code;
    return {skipped:false,state:stateForError(error),reason:typeof code==='string'?code:'ERROR'};
  }
}
