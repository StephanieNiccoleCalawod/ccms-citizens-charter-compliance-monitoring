'use client';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import ServiceFeedback from '../../components/public/ServiceFeedback.js';
function Complaint() { return <ServiceFeedback initialTab="complaint" initialTracking={useSearchParams().get('tracking') ?? ''} />; }
export default function ComplaintPage() {
  return <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-page text-sm text-slate-500" aria-busy="true">Loading…</div>}><Complaint /></Suspense>;
}
