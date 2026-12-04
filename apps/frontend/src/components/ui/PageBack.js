import Link from 'next/link';

export default function PageBack({ href, onClick, children, className = '', ...props }) {
  const classes = `inline-flex min-h-11 items-center gap-1.5 rounded text-sm font-semibold text-maroon-800 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-maroon-700 print:hidden ${className}`;
  const content = <><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m12 4-6 6 6 6" /></svg>{children}</>;
  return href ? <Link href={href} onClick={onClick} className={classes} {...props}>{content}</Link>
    : <button type="button" onClick={onClick} className={classes} {...props}>{content}</button>;
}
