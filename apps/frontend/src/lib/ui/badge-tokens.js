// Centralized CCMS semantic status badge and classification token system (pure JS, zero JSX).
// Separates workflow/record states, service complexity tiers, queue classifications, and risk classifications.

export const BADGE_PALETTE = Object.freeze({
  success: Object.freeze({ bg: '#DCFCE7', text: '#166534', border: '#BBF7D0' }),
  info: Object.freeze({ bg: '#DBEAFE', text: '#1D4ED8', border: '#BFDBFE' }),
  warning: Object.freeze({ bg: '#FEF3C7', text: '#92400E', border: '#FDE68A' }),
  danger: Object.freeze({ bg: '#FEE2E2', text: '#B91C1C', border: '#FECACA' }),
  neutral: Object.freeze({ bg: '#F1F5F9', text: '#475569', border: '#CBD5E1' }),
  violet: Object.freeze({ bg: '#F3E8FF', text: '#6B21A8', border: '#E9D5FF' }),
});

export const BADGE_TONES = Object.freeze({
  success: 'border border-[#BBF7D0] bg-[#DCFCE7] text-[#166534]',
  info: 'border border-[#BFDBFE] bg-[#DBEAFE] text-[#1D4ED8]',
  warning: 'border border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]',
  danger: 'border border-[#FECACA] bg-[#FEE2E2] text-[#B91C1C]',
  neutral: 'border border-[#CBD5E1] bg-[#F1F5F9] text-[#475569]',
  violet: 'border border-[#E9D5FF] bg-[#F3E8FF] text-[#6B21A8]',
  brand: 'border border-pup-maroon/30 bg-maroon-50 text-maroon-900',
  accent: 'border border-tag-border bg-tag-bg text-tag-text',
});

export const BADGE_BASE_CLASS =
  'inline-flex min-h-[22px] items-center gap-1.5 rounded-full px-2.5 py-0.5 font-sans text-xs font-semibold leading-tight select-none';

export const VARIANT_STYLES = Object.freeze({
  ...BADGE_TONES,

  // 1. Service Complexity (distinct category: soft green / amber / violet; never workflow icons)
  simple: BADGE_TONES.success,
  complex: BADGE_TONES.warning,
  highly_technical: BADGE_TONES.violet,

  // 2. Workflow & Record Statuses
  // Green: enabled entities and successfully completed/served/resolved work
  active: BADGE_TONES.success,
  ready: BADGE_TONES.success,
  enrolled: BADGE_TONES.success,
  completed: BADGE_TONES.success,
  completed_on_time: BADGE_TONES.success,
  served: BADGE_TONES.success,
  resolved: BADGE_TONES.success,
  approved: BADGE_TONES.success,
  compliant: BADGE_TONES.success,
  published: BADGE_TONES.success,
  synced: BADGE_TONES.success,
  sent: BADGE_TONES.success,

  // Blue: active in-progress work, re-queued/reinstated items, and newly received records
  in_progress: BADGE_TONES.info,
  processing: BADGE_TONES.info,
  requeued: BADGE_TONES.info,
  reinstated: BADGE_TONES.info,
  called: BADGE_TONES.info,
  received: BADGE_TONES.info,
  not_linked: BADGE_TONES.info,

  // Amber: waiting / pending / paused work and upcoming scheduled changes
  pending: BADGE_TONES.warning,
  waiting: BADGE_TONES.warning,
  on_hold: BADGE_TONES.warning,
  acknowledged: BADGE_TONES.warning,
  upcoming: BADGE_TONES.warning,

  // Red: overdue deadlines, failures, rejections, and late completions
  overdue: BADGE_TONES.danger,
  failed: BADGE_TONES.danger,
  rejected: BADGE_TONES.danger,
  denied: BADGE_TONES.danger,
  breach: BADGE_TONES.danger,
  completed_late: BADGE_TONES.danger,

  // Neutral Gray: cancelled, skipped, drafts, inactive/disabled records, and historical/ended states
  cancelled: BADGE_TONES.neutral,
  skipped: BADGE_TONES.neutral,
  no_show: BADGE_TONES.neutral,
  draft: BADGE_TONES.neutral,
  inactive: BADGE_TONES.neutral,
  disabled: BADGE_TONES.neutral,
  deactivated: BADGE_TONES.neutral,
  archived: BADGE_TONES.neutral,
  dissolved: BADGE_TONES.neutral,
  superseded: BADGE_TONES.neutral,
  auto_closed: BADGE_TONES.neutral,
  revoked: BADGE_TONES.neutral,
  expired: BADGE_TONES.neutral,

  // 3. Queue Classification (preserve priority amber/gold vs regular neutral)
  priority: BADGE_TONES.accent,
  regular: BADGE_TONES.neutral,

  // 4. Risk Classification
  low: BADGE_TONES.success,
  medium: BADGE_TONES.warning,
  at_risk: BADGE_TONES.warning,
  high: BADGE_TONES.danger,
});

export const VARIANT_MARKS = Object.freeze({
  success: 'check',
  active: 'check',
  ready: 'check',
  enrolled: 'check',
  completed: 'check',
  completed_on_time: 'check',
  served: 'check',
  resolved: 'check',
  approved: 'check',
  compliant: 'check',
  published: 'check',
  synced: 'check',
  sent: 'check',
  low: 'check',

  in_progress: 'activity',
  processing: 'activity',
  called: 'activity',

  pending: 'clock',
  waiting: 'clock',
  upcoming: 'clock',
  completed_late: 'clock',
  breach: 'clock',

  on_hold: 'pause',

  warning: 'exclamation',
  acknowledged: 'exclamation',
  at_risk: 'exclamation',
  medium: 'exclamation',

  danger: 'alert',
  overdue: 'alert',
  failed: 'alert',
  rejected: 'alert',
  denied: 'alert',
  high: 'alert',

  cancelled: 'x_circle',
  skipped: 'x_circle',
  no_show: 'x_circle',

  auto_closed: 'lock',
});

export const DEFAULT_LABELS = Object.freeze({
  simple: 'Simple',
  complex: 'Complex',
  highly_technical: 'Highly Technical',
  active: 'Active',
  inactive: 'Inactive',
  disabled: 'Disabled',
  in_progress: 'In progress',
  pending: 'Pending',
  waiting: 'Waiting',
  on_hold: 'On hold',
  completed: 'Completed',
  completed_on_time: 'Completed on time',
  completed_late: 'Completed late',
  served: 'Served',
  resolved: 'Resolved',
  requeued: 'Re-queued',
  cancelled: 'Cancelled',
  skipped: 'Skipped',
  auto_closed: 'Auto-closed',
  draft: 'Draft',
  published: 'Published',
  superseded: 'Superseded',
  overdue: 'Overdue',
  failed: 'Failed',
  rejected: 'Rejected',
  at_risk: 'At risk',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
});

/** The semantic color classes for a StatusBadge variant (falls back to neutral gray). */
export function statusTone(variant) {
  return VARIANT_STYLES[String(variant ?? '').toLowerCase()] || BADGE_TONES.neutral;
}

/** Semantic icon key for a StatusBadge variant, or null when text alone is cleaner. */
export function statusMark(variant) {
  return VARIANT_MARKS[String(variant ?? '').toLowerCase()] ?? null;
}
