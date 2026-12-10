// DEF-14: the character counter under a longer text field. `max` is always a ccms-shared/text-limits number (the same limit the server
// checks), never a second number kept here. The visible count is plain text; screen readers hear it only when the field is near or over
// the limit, so typing is not read out on every key.
export default function CharCounter({ id, value, max }) {
  const used = String(value ?? '').length;
  const near = used >= max * 0.9;
  return (
    <p id={id} className={`mt-1 text-right text-xs tabular-nums ${used > max ? 'font-semibold text-red-700' : near ? 'text-amber-800' : 'text-slate-600'}`} data-testid="char-counter" data-max={max}>
      <span aria-hidden="true">{used} / {max}</span>
      <span className="sr-only" aria-live="polite">{near ? `${used} of ${max} characters used.` : ''}</span>
    </p>
  );
}
