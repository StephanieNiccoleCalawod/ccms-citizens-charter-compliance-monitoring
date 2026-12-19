// Optional scheduler for a long-running worker. Run one instance outside the web process.
// Supply a direct Operations origin, never the public gateway. No requests until explicitly started.
import { setTimeout as wait } from 'node:timers/promises';

const { OPERATIONS_URL, CRON_SECRET } = process.env;
if (!OPERATIONS_URL || !CRON_SECRET) throw new Error('Set OPERATIONS_URL and CRON_SECRET');
const url = new URL('/api/jobs/notice-emails', OPERATIONS_URL);
if (url.username || url.password || (url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
  throw new Error('Use HTTPS for the Operations service');
}

const interval = 5 * 60_000;
for (;;) {
  const start = Date.now();
  try {
    const response = await fetch(url, {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(interval - 10000),
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    });
    if (!response.ok) throw new Error();
    const { job, sent, errors, failed, disabled, not_configured } = await response.json();
    if (job !== 'notice-emails') throw new Error();
    console.log(JSON.stringify({ job, sent, errors, failed, disabled, not_configured }));
  } catch {
    console.error('Operations notice scan failed. The scheduler will retry in the next cycle.');
  }
  await wait(Math.max(1000, interval - (Date.now() - start)));
}
