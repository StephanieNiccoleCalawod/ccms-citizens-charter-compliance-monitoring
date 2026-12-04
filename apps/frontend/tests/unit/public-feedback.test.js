import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('Public landing-page service feedback', () => {
  const hero = read('src/components/public/LandingHero.js');

  it('replaces the two feedback hero links with one labelled modal trigger and keeps complaint status separate', () => {
    assert.match(hero, /data-testid="hero-service-feedback"/);
    assert.match(hero, /Share service feedback/);
    assert.match(hero, /<Modal[\s\S]*title="Service feedback"/);
    assert.match(hero, /href="\/complaint\/status"/);
    assert.doesNotMatch(hero, /data-testid="hero-file-complaint"|data-testid="hero-rate-service"/);
  });

  it('offers the unchanged public rating and complaint paths in the accessible modal', () => {
    assert.match(hero, /href="\/rate"[\s\S]*data-testid="feedback-rate-service"/);
    assert.match(hero, /href="\/complaint"[\s\S]*data-testid="feedback-file-complaint"/);
    assert.match(hero, /showClose/);
    assert.match(hero, /fullScreenOnMobile/);
  });
});

describe('Low rating complaint hand-off', () => {
  it('offers, but never creates, an optional validated complaint only for a one- or two-star rating', () => {
    const rate = read('src/components/ratings/RatePage.js');
    assert.match(rate, /Number\(done\.stars\) <= 2/);
    assert.match(rate, /data-testid="rate-complaint-follow-up"/);
    assert.match(rate, /\/complaint\?tracking=\$\{encodeURIComponent\(done\.tracking_no\)\}/);
    assert.doesNotMatch(rate, /fileComplaint\(/);
  });

  it('passes the tracking number only into ComplaintForm, which still verifies it before displaying the submit form', () => {
    const route = read('src/app/complaint/page.js');
    const form = read('src/components/complaints/ComplaintForm.js');
    assert.match(route, /useSearchParams\(\)\.get\('tracking'\)/);
    assert.match(route, /<ComplaintForm initialTracking=/);
    assert.match(form, /useState\(\(\) => String\(initialTracking \?\? ''\)\.trim\(\)\)/);
    assert.match(form, /checkTrackingNumber\(value\)/);
    assert.match(form, /check\.status === 'found' \? \(/);
    assert.match(form, /fileComplaint\(form\)/);
  });
});
