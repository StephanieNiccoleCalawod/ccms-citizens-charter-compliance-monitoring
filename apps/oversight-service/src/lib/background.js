// Work that must not delay (or reveal anything through) the response. On the platform it runs after the response is sent (after() from
// next/server, as the outbox of the other services does); with no request around it (tests, scripts) after() throws and the task simply
// starts. A failure is swallowed: the caller has already answered.
import { after } from 'next/server.js';

export function background(task) {
  const run = () => Promise.resolve().then(task).catch(() => {});
  try {
    after(run);
  } catch {
    void run();
  }
}
