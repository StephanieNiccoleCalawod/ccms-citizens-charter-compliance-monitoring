// Receipt flow through the real gateway and Operations handlers.
import { strict as assert } from 'node:assert';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createGateway } from '../../api-gateway/src/lib/gateway.js';
import { POST as startTx } from '../src/app/api/transactions/route.js';
import { DELETE as receiptDelete, GET as receiptGet, POST as receiptPost } from '../src/app/api/transactions/[id]/receipt/route.js';
import { GET as receiptImage } from '../src/app/api/transactions/[id]/receipt/image/route.js';
import { createMemoryStorage, setReceiptStorage } from '../src/modules/receipts/storage.js';
import { resetData, seedCoreServices, setupTestEnv, SERVICE_A, tokens } from './helpers.js';

const ROUTES = [
  ['POST', /^\/api\/transactions$/, startTx],
  ['GET', /^\/api\/transactions\/([^/]+)\/receipt$/, receiptGet],
  ['POST', /^\/api\/transactions\/([^/]+)\/receipt$/, receiptPost],
  ['DELETE', /^\/api\/transactions\/([^/]+)\/receipt$/, receiptDelete],
  ['GET', /^\/api\/transactions\/([^/]+)\/receipt\/image$/, receiptImage],
];

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
function serve(handler) {
  return http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) || !chunks.length ? undefined : Buffer.concat(chunks) });
    const response = await handler(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
}
// The Operations app: the same handlers Next.js would route to.
const operationsApp = (request) => {
  const path = new URL(request.url).pathname;
  for (const [method, pattern, handler] of ROUTES) {
    const m = pattern.exec(path);
    if (m && method === request.method) return handler(request, { params: Promise.resolve(m[1] ? { id: m[1] } : {}) });
  }
  return new Response('{}', { status: 404 });
};

let env;
let base;
let servers = [];
let storage;
before(async () => {
  env = await setupTestEnv();
  seedCoreServices(env.core);
  await resetData(env.ds);
  storage = createMemoryStorage();
  setReceiptStorage(storage);
  const ops = serve(operationsApp);
  const opsPort = await listen(ops);
  // The gateway's token check: a valid user token signed by the test Identity keys.
  const tokenCheck = async (token) => {
    try {
      await env.keys.verifier(token);
      return { ok: true };
    } catch {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Authentication required' };
    }
  };
  const gateway = serve(createGateway({ targets: { operations: `http://127.0.0.1:${opsPort}` }, tokenCheck, trustProxy: true }));
  base = `http://127.0.0.1:${await listen(gateway)}/api/operations`;
  servers = [ops, gateway];
});
after(async () => {
  for (const s of servers) { s.close(); s.closeAllConnections?.(); }
  setReceiptStorage(null);
  await env?.teardown();
});

const json = async (r) => ({ status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null, headers: r.headers });
const send = (method, path, { token, body, headers = {} } = {}) => fetch(`${base}${path}`, {
  method,
  headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...headers },
  body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
}).then(json);

describe('through the gateway', () => {
  it('Start and receipts enforce role and scope through the gateway', async () => {
    const started = await send('POST', '/transactions', { token: tokens.officeStaffA, body: { client_has_no_email: true, service_id: SERVICE_A, client_type: 'EMPLOYEE', requirements_confirmed: true } });
    assert.equal(started.status, 201, JSON.stringify(started.body));
    const id = started.body.transaction_id;

    const form = new FormData();
    form.append('file', new File([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], 'receipt.png', { type: 'image/png' }));
    form.append('or_number', '00042');
    form.append('amount', '75.5');
    form.append('receipt_date', '2026-11-12');
    assert.equal((await send('POST', `/transactions/${id}/receipt`, { body: form })).status, 401);
    const up = await send('POST', `/transactions/${id}/receipt`, { token: tokens.officeHeadA, body: form });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.deepEqual([up.body.receipt.or_number, up.body.receipt.amount], ['00042', '75.50']);

    assert.equal((await send('GET', `/transactions/${id}/receipt`, { token: tokens.executive })).status, 403);
    assert.equal((await send('GET', `/transactions/${id}/receipt/image`, { token: tokens.executive })).status, 403);
    assert.equal((await send('GET', `/transactions/${id}/receipt/image`)).status, 401);
    assert.equal((await send('GET', `/transactions/${id}/receipt/image`, { token: tokens.officeStaffB })).status, 403);
    const image = await fetch(`${base}/transactions/${id}/receipt/image`, { headers: { authorization: `Bearer ${tokens.officeStaffA}` } });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('cache-control'), 'private, no-store');
    assert.equal(Buffer.from(await image.arrayBuffer())[0], 0x89);

    assert.equal((await send('DELETE', `/transactions/${id}/receipt`, { token: tokens.officeHeadA })).status, 200);
    assert.equal((await send('GET', `/transactions/${id}/receipt/image`, { token: tokens.officeStaffA })).status, 404, 'gone after delete');
    assert.equal(storage.objects.size, 0);

  });
});
