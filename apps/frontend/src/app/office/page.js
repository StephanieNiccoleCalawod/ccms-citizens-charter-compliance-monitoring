'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ROLES } from 'ccms-shared/roles';
import AppShell from '../../components/layout/AppShell.js';

// Office Home is retired for both Office Head and Office Staff; their home is the Dashboard (/).
// Keep /office as a redirect so old bookmarks land on the Dashboard instead of a 404.
function RedirectToDashboard() {
  const router = useRouter();
  useEffect(() => { router.replace('/'); }, [router]);
  return <p className="text-sm text-slate-500" role="status">Taking you to the Dashboard…</p>;
}

export default function OfficeHome() {
  return (
    <AppShell title="Office Home" subtitle="How your office is doing against the Citizen's Charter." allowedRoles={[ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]}>
      {() => <RedirectToDashboard />}
    </AppShell>
  );
}
