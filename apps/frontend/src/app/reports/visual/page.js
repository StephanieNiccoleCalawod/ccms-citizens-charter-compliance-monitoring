'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import AppShell from '../../../components/layout/AppShell.js';
import VisualReport from '../../../components/dashboard/VisualReport.js';
import { VISUAL_REPORT_ROLES, VISUAL_REPORT_TITLE, readVisualReportQuery } from '../../../lib/ui/visual-report.js';

// REV-01: the Dashboard as a print-ready visual report (Print / Save as PDF), for the filters in the address.
function Report({ user }) {
  const search = useSearchParams().toString();
  return <VisualReport key={search} user={user} query={readVisualReportQuery(search, user.role)} />;
}

export default function VisualReportPage() {
  return (
    <AppShell
      title={VISUAL_REPORT_TITLE}
      subtitle="The Dashboard's charts and figures for the chosen period, office and service, ready to print or save as PDF."
      breadcrumb={[{ label: 'Dashboard', href: '/' }, { label: VISUAL_REPORT_TITLE }]}
      allowedRoles={VISUAL_REPORT_ROLES}
    >
      {(user) => (
        <Suspense fallback={<p className="text-sm text-slate-600" role="status">Loading…</p>}>
          <Report user={user} />
        </Suspense>
      )}
    </AppShell>
  );
}
