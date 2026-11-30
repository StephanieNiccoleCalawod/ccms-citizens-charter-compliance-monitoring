'use client';

import { useEffect, useState } from 'react';
import { ROLE_LIST } from 'ccms-shared/roles';
import AccountShell from '../../components/layout/AccountShell.js';
import ErrorBanner from '../../components/feedback/ErrorBanner.js';
import AccountDetails from '../../components/account/AccountDetails.js';
import ChangePasswordForm from '../../components/account/ChangePasswordForm.js';
import WhatICanDo from '../../components/account/WhatICanDo.js';
import LoadingState from '../../components/ui/LoadingState.js';
import { getMe, getOfficeName } from '../../lib/api/account.js';
import { CLERK_PASSWORD_NOTE, showPasswordForm } from '../../lib/ui/account.js';

let cachedAccountMe = null;
let cachedAccountOfficeName = '';

function MyAccount() {
  const [me, setMe] = useState(() => cachedAccountMe);
  const [officeName, setOfficeName] = useState(() => cachedAccountOfficeName);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then(async (data) => {
        if (cancelled) return;
        cachedAccountMe = data;
        setMe(data);
        if (data.account.office_id) {
          const name = (await getOfficeName(data.account.office_id).catch(() => '')) || 'Your office';
          if (!cancelled) {
            cachedAccountOfficeName = name;
            setOfficeName(name);
          }
        }
      })
      .catch((err) => {
        if (!cancelled && !cachedAccountMe) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <ErrorBanner message={error} />;
  if (!me) return <LoadingState>Loading your account…</LoadingState>;
  return (
    <div className="space-y-6">
      <section className="card p-6" aria-label="Account profile">
        <AccountDetails account={me.account} officeName={officeName} signIn={me.sign_in} />
      </section>
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <section className="card p-6" aria-labelledby="acct-password">
          <h2 id="acct-password" className="mb-4 title-card">{showPasswordForm(me.sign_in) ? 'Change password' : 'Password'}</h2>
          {showPasswordForm(me.sign_in) ? <ChangePasswordForm /> : <p className="text-sm text-slate-600" data-testid="clerk-password-note">{CLERK_PASSWORD_NOTE}</p>}
        </section>
        <section className="card p-6" aria-label="What I can do">
          <WhatICanDo items={me.what_i_can_do} />
        </section>
      </div>
    </div>
  );
}

export default function AccountPage() {
  return (
    <AccountShell title="My account" subtitle="Your details, your password and what your role can do." allowedRoles={ROLE_LIST}>
      <MyAccount />
    </AccountShell>
  );
}
