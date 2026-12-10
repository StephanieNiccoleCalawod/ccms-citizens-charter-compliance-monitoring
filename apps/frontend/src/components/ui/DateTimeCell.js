import { formatDate, formatDateTime } from '../../lib/ui/date-format.js';
import { splitDateTime } from '../../lib/ui/audit-log.js';

/**
 * A table cell value shown as two lines: the date (14px, regular) over the time (12-13px, muted), both in the
 * existing CCMS format (Philippine time, MM/DD/YYYY and 12-hour). Each line stays whole, so a date or a time never
 * runs into the next column. `text` is an already formatted value. A date-only value shows the date alone: no time is invented. `empty` is shown
 * when there is no value. The stored value is never changed.
 */
export default function DateTimeCell({ value, text: given = null, dateOnly = false, empty = '-', className = '' }) {
  const text = given ?? (!value ? '' : dateOnly ? formatDate(String(value).slice(0, 10)) : formatDateTime(value));
  if (!text) return <span className="text-ink-muted">{empty}</span>;
  // Ready-made text (for example a due date) is split only when it really is 'MM/DD/YYYY h:mm AM'.
  const { date, time } = /^\d{2}\/\d{2}\/\d{4} \d{1,2}:\d{2} [AP]M$/.test(text) ? splitDateTime(text) : { date: text, time: '' };
  return (
    <span className={`block min-w-0 ${className}`.trim()}>
      <span className="block whitespace-nowrap text-sm font-normal tabular-nums text-ink">{date}</span>
      {time ? <span className="td-secondary block whitespace-nowrap tabular-nums">{time}</span> : null}
    </span>
  );
}
