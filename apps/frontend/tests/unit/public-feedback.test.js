import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

test('landing page links directly to feedback and keeps complaint status separate', () => {
  const hero = read('src/components/public/LandingHero.js');
  assert.match(hero, /href="\/rate"\s+data-testid="hero-service-feedback"/);
  assert.match(hero, /href="\/complaint\/status"/);
  assert.doesNotMatch(hero, /<Modal|feedbackOpen/);
});
test('public URLs select the appropriate shared tab and preserve the tracking value', () => {
  const shell = read('src/components/public/ServiceFeedback.js');
  assert.match(read('src/app/rate/page.js'), /<ServiceFeedback\s*\/>/);
  assert.match(read('src/app/complaint/page.js'), /initialTab="complaint"/);
  assert.match(read('src/app/complaint/page.js'), /useSearchParams\(\)\.get\('tracking'\)/);
  assert.match(shell, /role="tablist"/);
  assert.match(shell, /role="tabpanel"/);
  assert.match(shell, /<ComplaintForm key=\{tracking\} initialTracking=\{tracking\}/);
});
test('low rating handoff does not create a complaint and requires tracking verification', () => {
  const rate = read('src/components/ratings/RatePage.js');
  const form = read('src/components/complaints/ComplaintForm.js');
  assert.match(rate, /Number\(done\.stars\) <= 2/);
  assert.match(rate, /onComplaint\(done\.tracking_no/);
  assert.doesNotMatch(rate, /fileComplaint\(/);
  assert.match(form, /checkTrackingNumber\(value\)/);
  assert.match(form, /check\.status === 'found' \? \(/);
  assert.match(form, /fileComplaint\(form\)/);
});
