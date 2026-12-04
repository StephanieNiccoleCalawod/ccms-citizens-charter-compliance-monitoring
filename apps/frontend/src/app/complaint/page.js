'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import ComplaintForm from '../../components/complaints/ComplaintForm.js';

// Public: file a complaint without an account. A completed low rating can safely pass its own tracking number
// here; ComplaintForm still verifies it with the public tracking-check endpoint before a complaint can be submitted.
function Complaint() {
  return <ComplaintForm initialTracking={useSearchParams().get('tracking') ?? ''} />;
}

export default function ComplaintPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-page text-sm text-slate-500" aria-busy="true">Loading…</div>}>
      <Complaint />
    </Suspense>
  );
}
