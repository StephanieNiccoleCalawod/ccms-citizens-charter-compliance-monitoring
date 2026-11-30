import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  BADGE_BASE_CLASS,
  BADGE_PALETTE,
  BADGE_TONES,
  statusMark,
  statusTone,
} from '../../src/lib/ui/badge-tokens.js';
import { STATUS_TONE } from '../../src/lib/ui/access.js';
import { accessBadgeMeta } from '../../src/lib/ui/account.js';
import { TYPE_CATEGORIES } from '../../src/lib/api/calendar.js';
import { TONES } from '../../src/lib/ui/sync-status.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('CCMS System-Wide Semantic Status & Classification Badge Standardization', () => {
  it('defines centralized design tokens in badge-tokens.js and globals.css matching the semantic palette', () => {
    assert.deepEqual(BADGE_PALETTE.success, { bg: '#DCFCE7', text: '#166534', border: '#BBF7D0' });
    assert.deepEqual(BADGE_PALETTE.info, { bg: '#DBEAFE', text: '#1D4ED8', border: '#BFDBFE' });
    assert.deepEqual(BADGE_PALETTE.warning, { bg: '#FEF3C7', text: '#92400E', border: '#FDE68A' });
    assert.deepEqual(BADGE_PALETTE.danger, { bg: '#FEE2E2', text: '#B91C1C', border: '#FECACA' });
    assert.deepEqual(BADGE_PALETTE.neutral, { bg: '#F1F5F9', text: '#475569', border: '#CBD5E1' });
    assert.deepEqual(BADGE_PALETTE.violet, { bg: '#F3E8FF', text: '#6B21A8', border: '#E9D5FF' });

    const css = read('src/app/globals.css');
    for (const token of [
      '--color-badge-success-bg: #DCFCE7',
      '--color-badge-info-bg: #DBEAFE',
      '--color-badge-warning-bg: #FEF3C7',
      '--color-badge-danger-bg: #FEE2E2',
      '--color-badge-neutral-bg: #F1F5F9',
      '--color-badge-violet-bg: #F3E8FF',
      '@utility badge-success',
      '@utility badge-info',
      '@utility badge-warning',
      '@utility badge-danger',
      '@utility badge-neutral',
      '@utility badge-violet',
    ]) {
      assert.ok(css.includes(token), `Missing CSS token ${token}`);
    }
    assert.match(BADGE_BASE_CLASS, /\bmin-h-\[22px\]/);
    assert.match(BADGE_BASE_CLASS, /\bfont-sans\b/);
    assert.match(BADGE_BASE_CLASS, /\btext-xs\b/);
    assert.match(BADGE_BASE_CLASS, /\bfont-semibold\b/);
    assert.match(BADGE_BASE_CLASS, /\brounded-full\b/);
  });

  it('QA 1–6: enforces consistent workflow & record status colors and separates Active from In Progress', () => {
    for (const variant of ['active', 'ready', 'enrolled']) {
      assert.equal(statusTone(variant), BADGE_TONES.success, `${variant} must be Green`);
    }
    for (const variant of ['in_progress', 'processing', 'requeued', 'reinstated', 'called', 'received']) {
      assert.equal(statusTone(variant), BADGE_TONES.info, `${variant} must be Blue`);
    }
    assert.notEqual(statusTone('active'), statusTone('in_progress'), 'Active and In Progress must have distinct colors');

    for (const variant of ['pending', 'waiting', 'on_hold', 'acknowledged', 'upcoming']) {
      assert.equal(statusTone(variant), BADGE_TONES.warning, `${variant} must be Amber`);
    }
    for (const variant of ['completed', 'completed_on_time', 'served', 'resolved', 'approved', 'published']) {
      assert.equal(statusTone(variant), BADGE_TONES.success, `${variant} must be Green`);
    }
    for (const variant of ['overdue', 'failed', 'rejected', 'denied', 'breach', 'completed_late']) {
      assert.equal(statusTone(variant), BADGE_TONES.danger, `${variant} must be Red`);
    }
    for (const variant of ['cancelled', 'skipped', 'no_show', 'draft', 'inactive', 'disabled', 'deactivated', 'superseded', 'auto_closed']) {
      assert.equal(statusTone(variant), BADGE_TONES.neutral, `${variant} must be Neutral Gray`);
    }
  });

  it('QA 7–9 & Section 7: uses dedicated complexity/risk/queue colors and omits workflow icons on complexity tiers', () => {
    assert.equal(statusTone('simple'), BADGE_TONES.success);
    assert.equal(statusTone('complex'), BADGE_TONES.warning);
    assert.equal(statusTone('highly_technical'), BADGE_TONES.violet);

    assert.equal(statusMark('simple'), null);
    assert.equal(statusMark('complex'), null);
    assert.equal(statusMark('highly_technical'), null);

    assert.equal(statusTone('low'), BADGE_TONES.success);
    assert.equal(statusTone('medium'), BADGE_TONES.warning);
    assert.equal(statusTone('high'), BADGE_TONES.danger);

    assert.equal(statusTone('priority'), BADGE_TONES.accent);
    assert.equal(statusTone('regular'), BADGE_TONES.neutral);
  });

  it('QA 10: verifies equivalent status and complexity badges across all CCMS modules reuse centralized tokens & StatusBadge', () => {
    const queue = read('src/components/queue/QueuePanel.js');
    assert.match(queue, /item\.action === 'SERVED'\s*\?\s*'served'\s*:\s*item\.action === 'REINSTATED'\s*\?\s*'reinstated'\s*:\s*'skipped'/);
    assert.match(queue, /<StatusBadge variant=\{meta\.ready \? 'ready' : 'inactive'\}>/);
    assert.match(queue, /<StatusBadge variant=\{data\.queue_empty \? 'neutral' : 'waiting'\}>/);
    assert.match(queue, /<StatusBadge variant="requeued">/);

    const svcDetail = read('src/app/services/[id]/page.js');
    assert.match(svcDetail, /<StatusBadge variant=\{service\.classification\}>/);
    assert.match(svcDetail, /<StatusBadge variant="upcoming">Upcoming<\/StatusBadge>/);
    assert.match(svcDetail, /<StatusBadge variant="superseded">Superseded<\/StatusBadge>/);

    const publicSvc = read('src/components/service/PublicServiceView.js');
    assert.match(publicSvc, /<StatusBadge variant=\{service\.classification\}>/);
    assert.doesNotMatch(publicSvc, /#FFF4D9/);

    const startForm = read('src/components/transactions/StartTransactionForm.js');
    assert.match(startForm, /<StatusBadge variant=\{std\.classification\}>/);

    const opsTab = read('src/components/dashboard/office-head/OperationsTab.js');
    assert.match(opsTab, /variant="overdue"/);
    assert.match(opsTab, /variant="high"/);
    assert.match(opsTab, /variant="medium"/);
    assert.match(opsTab, /variant="low"/);

    const complaintsTab = read('src/components/dashboard/office-head/ComplaintsTab.js');
    assert.match(complaintsTab, /variant="overdue"/);
    assert.match(complaintsTab, /variant="acknowledged"/);
    assert.match(complaintsTab, /variant="resolved"/);
    assert.match(complaintsTab, /variant="received"/);

    const complaintStatus = read('src/components/complaints/ComplaintStatus.js');
    assert.match(complaintStatus, /<StatusBadge variant=\{state\.status\}>/);

    const lateRisk = read('src/components/analytics/LateRiskSection.js');
    assert.match(lateRisk, /<StatusBadge variant=\{lvl\.toLowerCase\(\)\}/);
    assert.match(lateRisk, /<StatusBadge variant="overdue">/);

    const regOverview = read('src/app/registry/RegistryOverview.js');
    assert.match(regOverview, /<StatusBadge variant=\{person\.status === 'ENROLLED' \? 'enrolled' : 'neutral'\}>/);
    assert.match(regOverview, /<StatusBadge variant="active">/);

    const importHist = read('src/app/registry/ImportHistory.js');
    assert.match(importHist, /<StatusBadge variant="failed">Failed<\/StatusBadge>/);
    assert.match(importHist, /<StatusBadge variant="completed">/);

    assert.equal(STATUS_TONE.PENDING, 'waiting');
    assert.equal(STATUS_TONE.GRANTED, 'approved');
    assert.equal(STATUS_TONE.DENIED, 'rejected');

    assert.ok(accessBadgeMeta('yes').className.includes('#DCFCE7'));
    assert.ok(accessBadgeMeta({ switch: 'S' }, { S: false }).className.includes('#F1F5F9'));
    assert.ok(accessBadgeMeta('own office').className.includes('#DBEAFE'));
    assert.ok(accessBadgeMeta('read only').className.includes('#F3E8FF'));

    assert.equal(TONES.good, BADGE_TONES.success);
    assert.equal(TONES.waiting, BADGE_TONES.warning);
    assert.equal(TONES.bad, BADGE_TONES.danger);

    assert.ok(TYPE_CATEGORIES.every((c) => c.badge.includes('border ')));
  });
});
