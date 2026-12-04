'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import PageBack from '../../../components/ui/PageBack.js';
import ErrorBanner from '../../../components/feedback/ErrorBanner.js';
import PublicHeader from '../../../components/layout/PublicHeader.js';
import PublicServiceView from '../../../components/service/PublicServiceView.js';
import { publicFetch } from '../../../lib/api/client.js';
import { DIRECTORY_PATH } from '../../../lib/ui/public-directory.js';
import { PUBLIC_SERVICES_API } from '../../../lib/api/catalogue.js';

export default function PublicServiceDetail() {
  const { id } = useParams();
  const router = useRouter();
  const [state, setState] = useState({ loading: true, service: null, error: null });

  function backToServices(event) {
    event.preventDefault();
    const cameFromCatalogue = window.sessionStorage.getItem('ccms:catalogue-return') === '1';
    window.sessionStorage.removeItem('ccms:catalogue-return');
    if (cameFromCatalogue && window.history.length > 1) router.back();
    else router.push(DIRECTORY_PATH);
  }

  useEffect(() => {
    let cancelled = false;
    publicFetch(`${PUBLIC_SERVICES_API}/${encodeURIComponent(id)}`)
      .then((data) => {
        if (!cancelled) setState({ loading: false, service: data.service, error: null });
      })
      .catch((err) => {
        if (!cancelled) setState({ loading: false, service: null, error: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const service = state.service;

  return (
    <div className="min-h-screen bg-slate-50">
      <PublicHeader />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <PageBack href={DIRECTORY_PATH} onClick={backToServices}>Back to all services</PageBack>
        <ErrorBanner message={state.error} />
        {state.loading ? <p className="text-sm text-slate-500">Loading service…</p> : null}
        {service ? (
          <PublicServiceView service={service} />
        ) : null}
      </main>
    </div>
  );
}
