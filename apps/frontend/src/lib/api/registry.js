// CC043: Student and Alumni Registry as the browser calls it, through the gateway:
// /api/operations/registry/* arrives at the Operations service as /api/registry/*.
//
//   POST /api/operations/registry/imports   multipart/form-data: file (CSV or XLSX), dryRun ("true" | "false")
//   GET  /api/operations/registry/imports   the import history
//   GET  /api/operations/registry/summary   totals by status and by program
//
// Demo mode (NEXT_PUBLIC_REGISTRY_DEMO=true, development builds only) swaps in an in-browser stand-in so the screen can be
// shown without the service. It is never used otherwise.
import { apiFetch } from '../auth/session.js';
import { createDemoFetcher } from './registry-demo.js';

export const REGISTRY_API = '/api/operations/registry';
export const REGISTRY_IMPORTS_API = `${REGISTRY_API}/imports`;
export const REGISTRY_SUMMARY_API = `${REGISTRY_API}/summary`;

/** True only in a development build started with NEXT_PUBLIC_REGISTRY_DEMO=true. */
// (Written with literal process.env names so Next.js can put the values into the browser bundle.)
export function isRegistryDemo(flag = process.env.NEXT_PUBLIC_REGISTRY_DEMO, nodeEnv = process.env.NODE_ENV) {
  return flag === 'true' && nodeEnv !== 'production';
}

let demoFetcher = null;
/** The fetcher the screen uses: the signed-in apiFetch, or the demo stand-in in demo mode. */
export function registryFetcher() {
  if (!isRegistryDemo()) return apiFetch;
  demoFetcher ??= createDemoFetcher();
  return demoFetcher;
}

export function buildImportBody(file, dryRun) {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('dryRun', dryRun ? 'true' : 'false');
  return form;
}

// POST /imports with dryRun=true validates only and writes nothing; dryRun=false imports (all or nothing).
export const importRegistry = (file, { dryRun }, fetcher = apiFetch) => fetcher(REGISTRY_IMPORTS_API, { method: 'POST', body: buildImportBody(file, dryRun) });
export const checkRegistryFile = (file, fetcher = apiFetch) => importRegistry(file, { dryRun: true }, fetcher);
export const listRegistryImports = (fetcher = apiFetch) => fetcher(REGISTRY_IMPORTS_API);
export const getRegistrySummary = (fetcher = apiFetch) => fetcher(REGISTRY_SUMMARY_API);

export const REGISTRY_DIRECTORY_API = `${REGISTRY_API}/people`;
export function listRegistryPeople({ q = '', program = '', status = '', page = 1, pageSize = 50 } = {}, fetcher = apiFetch) {
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  if (q.trim()) params.set('q', q.trim());
  if (program) params.set('program', program);
  if (status) params.set('status', status);
  return fetcher(`${REGISTRY_DIRECTORY_API}?${params}`);
}

// CC044: GET /api/operations/registry/search?q=&status= (Office Staff, Office Head, Super Admin; 30 per minute per user).
// status: STUDENT (enrolled) or ALUMNI. Results never include the registry email. Never cached.
export const REGISTRY_SEARCH_API = `${REGISTRY_API}/search`;
export function searchRegistry(q, status, fetcher = apiFetch) {
  const params = new URLSearchParams({ q });
  if (status) params.set('status', status);
  return fetcher(`${REGISTRY_SEARCH_API}?${params}`);
}
