'use client';

import PublicFooter from '../layout/PublicFooter.js';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import BrandMark from '../ui/BrandMark.js';
import Modal from '../modals/Modal.js';
import { BRAND } from '../../lib/constants/brand.js';
import { DIRECTORY_PATH, directoryHref } from '../../lib/ui/public-directory.js';

// The public landing page (signed out, "/"): the campus photo under a maroon wash, the headline, a search box, a primary
// queue-ticket CTA (/queue/take), Service Directory CTA (DIRECTORY_PATH), and a public feedback chooser; nothing is fetched here.
export default function LandingHero() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  function onSubmit(event) {
    event.preventDefault();
    router.push(directoryHref(query));
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#570D12] text-white">
      <div className="flex min-h-dvh flex-col">
      <header className="bg-[#570D12]">
        <div className="mx-auto flex max-w-[90rem] items-center justify-between gap-3 px-4 py-4 sm:px-8 sm:py-6 lg:px-16">
          <Link href="/" className="flex min-w-0 flex-1 items-center gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FFDF00]">
            <BrandMark size={40} />
            <span className="min-w-0">
              <span className="block text-sm font-bold leading-tight sm:text-base">Polytechnic University of the Philippines, Quezon City Campus</span>
              <span className="mt-1 block text-xs font-semibold leading-tight text-white/75">Citizen’s Charter Monitoring and Compliance System</span>
            </span>
          </Link>
          <Link href="/login" className="shrink-0 rounded-lg border border-[#FFDF00] px-3 py-2 text-sm font-semibold text-[#FFDF00] transition hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FFDF00] sm:px-5 sm:py-2.5">
            Staff Login
          </Link>
        </div>
      </header>

      <main className="relative isolate flex flex-1 items-center overflow-hidden">
        {/* The pylon is at 65% across the photo. From the tablet size up the photo is 129% as wide as the screen (the extra is cropped on the right), which puts the pylon about 84% across, clear of the text. */}
        <div className="absolute inset-0 -z-10" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/Background.jpg" alt="" data-testid="hero-photo" className="h-full w-full object-cover object-[70%_50%] md:w-[129%] md:max-w-none md:object-[65%_25%]" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#570D12]/85 via-[#570D12]/50 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-b from-[#570D12]/20 via-transparent to-[#570D12]/30" />
        </div>

        <div className="mx-auto w-full max-w-[90rem] px-4 py-12 sm:px-8 sm:py-16 lg:px-16">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-white/80 sm:text-sm">Citizen&rsquo;s Charter &middot; {BRAND.campus}</p>
          <h1 className="mt-5 max-w-[12.5em] font-serif text-4xl font-normal leading-[1.08] text-[#F8F5F0] sm:text-6xl lg:text-[4.5rem]">
            Find a service. Know <em className="text-[#FFDF00]">what to bring</em> and how long it takes.
          </h1>
          <p className="mt-6 text-base text-white/90 sm:text-lg">Search the Citizen&rsquo;s Charter before you visit an office.</p>

          <form onSubmit={onSubmit} role="search" className="mt-8 flex w-full max-w-xl items-center gap-2 rounded-2xl bg-[#F8F5F0] p-2 shadow-lg focus-within:ring-2 focus-within:ring-[#FFDF00]">
            <label className="sr-only" htmlFor="landing-search">Search by service or office name</label>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="ml-2 h-5 w-5 shrink-0 text-slate-500" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              id="landing-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by service or office name"
              className="min-w-0 flex-1 bg-transparent px-1 py-2.5 text-base text-slate-900 placeholder:text-slate-500 focus:outline-none"
            />
            <button type="submit" className="shrink-0 rounded-xl bg-[#570D12] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-pup-maroon focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon focus-visible:ring-offset-2">
              Search
            </button>
          </form>

          <div className="mt-5 flex flex-wrap items-center gap-3" data-testid="hero-actions">
            <Link
              href="/queue/take"
              data-testid="hero-take-queue"
              className="inline-flex items-center gap-2.5 rounded-xl border border-[#F5C518] bg-[#F5C518] px-5 py-3 text-[15px] font-bold text-[#2B0A0D] shadow-sm transition hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#570D12]"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[18px] w-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z" />
                <path d="M13 5v2" />
                <path d="M13 17v2" />
                <path d="M13 11v2" />
              </svg>
              Take a Queue Number
            </Link>
            <Link
              href={DIRECTORY_PATH}
              className="inline-flex items-center gap-2.5 rounded-xl border border-white/25 bg-white/[0.04] px-5 py-3 text-[15px] font-bold text-white transition hover:border-white/40 hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FFDF00] focus-visible:ring-offset-2 focus-visible:ring-offset-[#570D12]"
            >
              Browse all services
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            </Link>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-white/80 sm:text-[13px]">
            <p>Every service shows its requirements, steps, and processing time.</p>
            <button
              type="button"
              onClick={() => setFeedbackOpen(true)}
              data-testid="hero-service-feedback"
              className="inline-flex items-center gap-1.5 font-semibold text-[#F5C518] transition hover:text-[#FFDF00] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FFDF00] focus-visible:ring-offset-2 focus-visible:ring-offset-[#570D12]"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                <path d="M12 7v4" />
                <path d="M12 15h.01" />
              </svg>
              Share service feedback <span aria-hidden="true">&rarr;</span>
            </button>
            <Link
              href="/complaint/status"
              data-testid="hero-complaint-status"
              className="inline-flex items-center gap-1 font-semibold text-white/90 transition hover:text-[#FFDF00] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FFDF00] focus-visible:ring-offset-2 focus-visible:ring-offset-[#570D12]"
            >
              Check complaint status <span aria-hidden="true">&rarr;</span>
            </Link>
          </div>
        </div>
      </main>

      <Modal
        open={feedbackOpen}
        title="Service feedback"
        onClose={() => setFeedbackOpen(false)}
        showClose
        widthClass="max-w-lg"
        fullScreenOnMobile
      >
        <p className="text-sm text-ink-muted">Choose the option that best fits your experience. You do not need an account.</p>
        <div className="mt-4 grid gap-3">
          <Link
            href="/rate"
            data-testid="feedback-rate-service"
            className="rounded-xl border border-line bg-surface p-4 transition-colors hover:border-pup-maroon hover:bg-surface-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
          >
            <span className="block font-semibold text-ink">Rate a service</span>
            <span className="mt-1 block text-sm text-ink-muted">Use the one-time rating code from your QR-enabled receipt or completion email.</span>
          </Link>
          <Link
            href="/complaint"
            data-testid="feedback-file-complaint"
            className="rounded-xl border border-line bg-surface p-4 transition-colors hover:border-pup-maroon hover:bg-surface-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
          >
            <span className="block font-semibold text-ink">File a complaint</span>
            <span className="mt-1 block text-sm text-ink-muted">Tell us about a concern. We will confirm the transaction before you can submit it.</span>
          </Link>
        </div>
      </Modal>
      </div>
      <PublicFooter />
    </div>
  );
}
