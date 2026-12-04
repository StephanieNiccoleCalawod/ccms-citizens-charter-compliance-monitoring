'use client';

import AppShell from '../../components/layout/AppShell.js';
import QueuePanel from '../../components/queue/QueuePanel.js';
import { ROLES } from 'ccms-shared/roles';
import { QUEUE_PAGE_ROLES } from '../../lib/ui/queue.js';

// The Executive monitors queues; operators retain the queue console.
export default function Queue() {
  return (
    <AppShell
      title="Queue"
      subtitle={(user) => user.role === ROLES.EXECUTIVE ? 'Monitor service counter queues across all offices.' : 'View and manage service counter queues.'}
      allowedRoles={QUEUE_PAGE_ROLES}
    >
      {(user) => <QueuePanel user={user} />}
    </AppShell>
  );
}
