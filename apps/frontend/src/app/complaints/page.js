'use client';

import { Suspense, useState } from 'react';
import PageBack from '../../components/ui/PageBack.js';
import { ROLES } from 'ccms-shared/roles';
import AppShell from '../../components/layout/AppShell.js';
import ComplaintsPage from '../../components/complaints/ComplaintsPage.js';

// Complaints for staff: Super Admin and Office Head handle them; the Executive reads (K14); Office Staff read their own office while switch STAFF_VIEW_COMPLAINTS is on.
// The public filing form stays at /complaint (no login).
export default function Complaints() {
  const [back, setBack] = useState(null);
  return (
    <AppShell title="Complaints" eyebrow={back ? <PageBack onClick={back}>Back to complaints</PageBack> : null} subtitle="Complaints filed by citizens, with their due dates." allowedRoles={[ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.EXECUTIVE, ROLES.OFFICE_STAFF]}>
      {(user) => <Suspense fallback={null}><ComplaintsPage user={user} setPageBack={setBack} /></Suspense>}
    </AppShell>
  );
}
