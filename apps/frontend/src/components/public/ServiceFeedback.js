'use client';
import { useEffect, useRef, useState } from 'react';
import { codeFromHash } from '../../lib/ui/ratings.js';
import PublicHeader from '../layout/PublicHeader.js';
import PublicFooter from '../layout/PublicFooter.js';
import PageBack from '../ui/PageBack.js';
import RatePage from '../ratings/RatePage.js';
import ComplaintForm from '../complaints/ComplaintForm.js';

export default function ServiceFeedback({ initialTab = 'rating', initialTracking = '' }) {
  const [tab, setTab] = useState(initialTab);
  const [tracking, setTracking] = useState(initialTracking);
  const tabRefs = useRef({});
  useEffect(() => {
    const openRating = (event) => { if (codeFromHash(new URL(event.newURL).hash)) setTab('rating'); };
    window.addEventListener('hashchange', openRating);
    return () => window.removeEventListener('hashchange', openRating);
  }, []);
  function selectTab(next, focus = false) {
    setTab(next);
    if (focus) tabRefs.current[next]?.focus();
  }
  function handleKeys(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'rating' : event.key === 'End' ? 'complaint' : tab === 'rating' ? 'complaint' : 'rating';
    selectTab(next, true);
  }
  function followUp(value) {
    setTracking(value);
    selectTab('complaint', true);
  }
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <PublicHeader />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
        <div className="mb-4"><PageBack href="/">Back to home</PageBack></div>
        <h1 className="title-page mb-5">Service feedback</h1>
        <div className="card p-6">
          <div role="tablist" aria-label="Service feedback" onKeyDown={handleKeys} className="mb-6 flex border-b border-slate-200">
            {[['rating', 'Rate a service'], ['complaint', 'File a complaint']].map(([key, label]) => (
              <button key={key} ref={(el) => { tabRefs.current[key] = el; }} type="button" role="tab" id={`feedback-tab-${key}`} aria-selected={tab === key} aria-controls={`feedback-panel-${key}`} tabIndex={tab === key ? 0 : -1} onClick={() => selectTab(key)}
                className={`flex-1 border-b-2 px-3 py-3 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon ${tab === key ? 'border-pup-maroon text-pup-maroon' : 'border-transparent text-slate-600 hover:text-pup-maroon'}`}>{label}</button>
            ))}
          </div>
          <div role="tabpanel" id="feedback-panel-rating" aria-labelledby="feedback-tab-rating" hidden={tab !== 'rating'}><RatePage onComplaint={followUp} /></div>
          <div role="tabpanel" id="feedback-panel-complaint" aria-labelledby="feedback-tab-complaint" hidden={tab !== 'complaint'}><ComplaintForm key={tracking} initialTracking={tracking} /></div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
