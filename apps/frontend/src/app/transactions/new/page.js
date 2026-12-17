'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ROLES } from 'ccms-shared/roles';
import AppShell from '../../../components/layout/AppShell.js';
import StartTransactionForm from '../../../components/transactions/StartTransactionForm.js';
import { TRANSACTION_OPERATOR_ROLES } from '../../../lib/auth/permissions.js';
import { ADD_NOT_ALLOWED_NOTICE } from '../../../lib/ui/transaction-list.js';

/** REV-03: Super Admin no longer adds transactions; an old link or bookmark goes back to the list, which says why. */
function BackToList() {
  const router = useRouter();
  useEffect(() => {
    router.replace(`/transactions?notice=${ADD_NOT_ALLOWED_NOTICE}`);
  }, [router]);
  return <p className="text-sm text-slate-600" role="status">Only Office Heads and Office Staff add transactions. Opening the Transactions list…</p>;
}

export default function StartTransactionPage() {
  return (
    <AppShell
      title="Add transaction"
      subtitle="Record a new service transaction. The standard in force today is saved with it."
      breadcrumb={[{ label: 'Transactions', href: '/transactions' }, { label: 'Add transaction' }]}
      // Super Admin is let in only to be sent back to the list with a message; the form is for operators (Operations answers 403 too).
      allowedRoles={[ROLES.SUPER_ADMIN, ...TRANSACTION_OPERATOR_ROLES]}
    >
      {(user) => (TRANSACTION_OPERATOR_ROLES.includes(user.role) ? <StartTransactionForm user={user} /> : <BackToList />)}
    </AppShell>
  );
}
