'use client';

import { useEffect, useRef, useState } from 'react';
import { ROLE_LIST } from 'ccms-shared/roles';
import AccountShell from '../../components/layout/AccountShell.js';
import ErrorBanner from '../../components/feedback/ErrorBanner.js';
import AccountDetails from '../../components/account/AccountDetails.js';
import ChangePasswordModal from '../../components/account/ChangePasswordModal.js';
import WhatICanDo from '../../components/account/WhatICanDo.js';
import Button from '../../components/ui/Button.js';
import LoadingState from '../../components/ui/LoadingState.js';
import { getMe, getOfficeName } from '../../lib/api/account.js';
import { CLERK_PASSWORD_NOTE, showPasswordForm } from '../../lib/ui/account.js';

let cachedAccountMe = null;
let cachedAccountOfficeName = null;
let cachedAccountOfficeError = false;

function MyAccount() {
  const [me, setMe] = useState(() => cachedAccountMe);
  const [officeName, setOfficeName] = useState(() => cachedAccountOfficeName);
  const [officeError, setOfficeError] = useState(() => cachedAccountOfficeError);
  const [error, setError] = useState(null);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const changePasswordBtnRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then(async (data) => {
        if (cancelled) return;
        cachedAccountMe = data;
        setMe(data);
        if (!data.account.office_id) {
          cachedAccountOfficeName = null;
          cachedAccountOfficeError = false;
          setOfficeName(null);
          setOfficeError(false);
          return;
        }
        try {
          // Always refetched on every mount (not just when uncached), so an admin's reassignment shows up the
          // next time this page loads - never the office name a previous visit happened to cache.
          const name = await getOfficeName(data.account.office_id);
          if (cancelled) return;
          cachedAccountOfficeName = name || null;
          cachedAccountOfficeError = !name;
          setOfficeName(cachedAccountOfficeName);
          setOfficeError(cachedAccountOfficeError);
        } catch {
          if (cancelled) return;
          cachedAccountOfficeName = null;
          cachedAccountOfficeError = true;
          setOfficeName(null);
          setOfficeError(true);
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
        <AccountDetails
          account={me.account}
          officeName={officeName}
          officeError={officeError}
          signIn={me.sign_in}
          headerRight={showPasswordForm(me.sign_in) ? (
            <>
              <Button ref={changePasswordBtnRef} variant="secondary" onClick={() => setPasswordModalOpen(true)} data-testid="change-password-open">
                Change password
              </Button>
              <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} returnFocusRef={changePasswordBtnRef} />
            </>
          ) : <p className="text-sm text-slate-600" data-testid="clerk-password-note">{CLERK_PASSWORD_NOTE}</p>}
        />
      </section>
      <section className="card p-6" aria-label="What I can do">
        <WhatICanDo items={me.what_i_can_do} />
      </section>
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
