import {
  BADGE_BASE_CLASS,
  BADGE_TONES,
  DEFAULT_LABELS,
  VARIANT_MARKS,
  VARIANT_STYLES,
  statusMark,
  statusTone,
} from '../../lib/ui/badge-tokens.js';

export {
  BADGE_BASE_CLASS,
  BADGE_TONES,
  DEFAULT_LABELS,
  VARIANT_MARKS,
  VARIANT_STYLES,
  statusMark,
  statusTone,
};

function startsWithTextMark(node) {
  if (typeof node === 'string') return /^[✓!▲●Ⅱ◷★☆]/.test(node.trim());
  if (Array.isArray(node)) {
    const first = node.find((item) => typeof item !== 'string' || item.trim().length > 0);
    return startsWithTextMark(first);
  }
  return false;
}

function BadgeMark({ mark }) {
  if (!mark) return null;
  if (mark === 'check') {
    return (
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="6" cy="6" r="4.5" />
        <path d="m4 6.1 1.4 1.4 2.7-2.8" />
      </svg>
    );
  }
  if (mark === 'activity') {
    return (
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M1.5 6h2l1.35-3.1 2.3 6.2L8.5 6h2" />
      </svg>
    );
  }
  if (mark === 'clock') {
    return (
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="6" cy="6" r="4.5" />
        <path d="M6 3.6v2.5l1.6 1" />
      </svg>
    );
  }
  if (mark === 'pause') {
    return (
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <circle cx="6" cy="6" r="4.5" />
        <path d="M4.75 4.2v3.6M7.25 4.2v3.6" />
      </svg>
    );
  }
  if (mark === 'exclamation') {
    return (
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <circle cx="6" cy="6" r="4.5" />
        <path d="M6 3.5v2.8" />
        <circle cx="6" cy="8.3" r="0.55" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (mark === 'alert') {
    return (
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 2.1 10.6 9.9H1.4L6 2.1Z" />
        <path d="M6 4.9v2.2" />
        <circle cx="6" cy="8.45" r="0.5" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (mark === 'x_circle') {
    return (
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <circle cx="6" cy="6" r="4.5" />
        <path d="m4.3 4.3 3.4 3.4M7.7 4.3 4.3 7.7" />
      </svg>
    );
  }
  if (mark === 'lock') {
    return (
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2.75" y="5.5" width="6.5" height="4.25" rx="1" />
        <path d="M4.25 5.5V4.1a1.75 1.75 0 0 1 3.5 0v1.4" />
      </svg>
    );
  }
  if (mark === 'dot') {
    return (
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0" fill="currentColor">
        <circle cx="6" cy="6" r="3" />
      </svg>
    );
  }
  return null;
}

/**
 * Reusable CCMS status and classification pill badge: one shape, one size, and centralized semantic meaning.
 * Green/blue/amber/red/neutral/violet tokens separate workflow statuses, service complexity tiers,
 * queue classifications, and risk classifications while pairing color with text and accessible SVG icons.
 */
export default function StatusBadge({ variant = 'simple', children, className = '', title, ...props }) {
  const normalizedVariant = String(variant).toLowerCase();
  const colorStyle = statusTone(normalizedVariant);
  const label = children ?? DEFAULT_LABELS[normalizedVariant] ?? variant;
  const mark = startsWithTextMark(label) ? null : statusMark(normalizedVariant);
  const wrapClass = className.includes('whitespace-normal') ? '' : 'whitespace-nowrap';

  return (
    <span
      title={title}
      className={`${BADGE_BASE_CLASS} ${wrapClass} ${colorStyle} ${className}`.replace(/\s+/g, ' ').trim()}
      {...props}
    >
      <BadgeMark mark={mark} />
      <span>{label}</span>
    </span>
  );
}
