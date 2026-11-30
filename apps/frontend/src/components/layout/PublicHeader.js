import { BRAND } from '../../lib/constants/brand.js';
import Link from 'next/link';
import BrandMark from '../ui/BrandMark.js';

// Header for the public (no login) pages.
export default function PublicHeader({ overlay = false }) {
  return (
    <header className={overlay ? 'absolute inset-x-0 top-0 z-10 text-white' : 'bg-maroon-900 text-white'}>
      <div className={`mx-auto flex items-center justify-between gap-3 px-4 py-4 ${overlay ? 'max-w-6xl' : 'max-w-5xl'}`}>
        <Link href="/" className="flex items-center gap-3">
          <BrandMark size={40} />
          <div>
            <p className="text-sm font-bold leading-tight">{BRAND.campus}</p>
            <p className="text-xs text-white/70">{BRAND.system}</p>
          </div>
        </Link>
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <nav aria-label="Public links" className="flex items-center gap-3 text-sm font-medium">
            <Link href="/directory" className="rounded px-1.5 py-1 text-white/90 transition hover:text-gold-400 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-gold-400">
              Browse services
            </Link>
            <Link href="/rate" className="rounded px-1.5 py-1 text-white/90 transition hover:text-gold-400 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-gold-400">
              Rate a service
            </Link>
          </nav>
          <Link href="/login" className="rounded-md border border-gold-500 px-4 py-2 text-sm font-semibold text-gold-400 transition hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold-400">
            Staff Login
          </Link>
        </div>
      </div>
    </header>
  );
}
