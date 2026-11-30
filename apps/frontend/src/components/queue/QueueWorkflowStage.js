// Queue Management 2-column + full-width bottom workflow stage card shell (Issue Ticket, Waiting, Call Next, Now Serving, Recently Served).
// Pure presentation: no business logic, no copy of its own. Every title/label is passed in by the caller so the
// literal text stays where tests that read QueuePanel.js as source expect to find it.
export default function QueueWorkflowStage({
  stage,
  title,
  icon = null,
  eyebrow = null,
  headerMeta = null,
  tone = 'default',
  className = '',
  bodyClassName = '',
  headingId,
  'data-testid': testId,
  children,
}) {
  return (
    <div
      data-testid={testId}
      className={`card flex min-w-0 flex-col ${tone === 'muted' ? 'bg-[#F8FAFC]' : ''} ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            aria-hidden="true"
            className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-pup-maroon font-sans text-[11px] font-bold text-white"
          >
            {stage}
          </span>
          {icon}
          <div className="min-w-0 flex-1">
            {eyebrow ? (
              <span className="block font-sans text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                {eyebrow}
              </span>
            ) : null}
            {headingId ? (
              <h2 id={headingId} className="title-card leading-snug">
                {title}
              </h2>
            ) : (
              <span className="title-card block leading-snug">{title}</span>
            )}
          </div>
        </div>
        {headerMeta ? <div className="flex shrink-0 items-center gap-2">{headerMeta}</div> : null}
      </div>
      <div className={`flex flex-col p-4 sm:p-5 ${bodyClassName}`.trim()}>{children}</div>
    </div>
  );
}
