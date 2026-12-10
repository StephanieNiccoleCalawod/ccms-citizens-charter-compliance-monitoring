export default function QueueTicketCard({ kind, children }) {
  const waiting = kind === 'waiting';
  return <li data-testid={waiting ? 'waiting-ticket' : 'called-ticket'} className={waiting
    ? 'rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-3 transition-colors hover:border-slate-300'
    : 'rounded-xl border border-pup-maroon-subtle bg-pup-maroon-light/40 p-4'}>{children}</li>;
}
