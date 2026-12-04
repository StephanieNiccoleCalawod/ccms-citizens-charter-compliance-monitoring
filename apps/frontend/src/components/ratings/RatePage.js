'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { submitRating } from '../../lib/api/ratings.js';
import { STAR_LABEL, STAR_VALUES, cleanCode, codeFromHash, ratingErrors, ratingFailure, showCode } from '../../lib/ui/ratings.js';
import PublicHeader from '../layout/PublicHeader.js';
import PublicFooter from '../layout/PublicFooter.js';

// Public rating page (CC057): no sign-in, a code from the receipt, 1 to 5 stars, once per code. No name, no comment, nothing about the person.
export default function RatePage() {
  const [code, setCode] = useState('');
  const [stars, setStars] = useState(0);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState(null);

  // The receipt link carries the code after the # ("/rate#CODE"). Read it once, fill the field, and take it out of the address bar so it
  // is not kept in the history or copied by mistake. The hash is never sent to the server.
  useEffect(() => {
    const fromLink = codeFromHash(window.location.hash);
    if (!fromLink) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of the address on first load
    setCode(fromLink);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const found = ratingErrors({ code, stars });
    setErrors(found); setProblem('');
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const result = await submitRating({ code: cleanCode(code), stars });
      setDone({ ...result, stars });
    } catch (failure) { setProblem(ratingFailure(failure)); } finally { setBusy(false); }
  }

  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-lg px-4 py-10" data-testid="rate-page">
        {done ? (
          <div className="card space-y-2 p-6 text-center" role="status" data-testid="rate-thanks">
            <h1 className="text-xl font-bold text-maroon-950">Thank you!</h1>
            <p className="text-sm text-slate-700">Your rating of {done.service_name ? `“${done.service_name}”` : 'the service'} was received. The code cannot be used again.</p>
            {Number(done.stars) <= 2 ? (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-left" data-testid="rate-complaint-follow-up">
                <h2 className="font-semibold text-ink">Would you like to file a complaint?</h2>
                <p className="mt-1 text-sm text-ink-muted">This is optional. We will verify the same transaction before a complaint can be submitted.</p>
                <Link
                  href={done.tracking_no ? `/complaint?tracking=${encodeURIComponent(done.tracking_no)}` : '/complaint'}
                  className="mt-3 inline-flex rounded-lg border border-pup-maroon px-3 py-2 text-sm font-semibold text-pup-maroon transition-colors hover:bg-pup-maroon hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-pup-maroon"
                >
                  File a complaint
                </Link>
              </div>
            ) : null}
          </div>
        ) : (
          <form className="card space-y-5 p-6" onSubmit={submit} noValidate>
            <div>
              <h1 className="text-xl font-bold text-maroon-950">Rate the service you received</h1>
              <p className="mt-1 text-sm text-slate-600">Enter the one-time rating code from your slip or completion email and choose a number of stars. We do not ask for your name or a comment.</p>
            </div>
            {problem ? <p className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800" role="alert" data-testid="rate-problem">{problem}</p> : null}
            <div>
              <label htmlFor="rate-code" className="label">Rating code</label>
              <input id="rate-code" className="input font-mono tracking-widest" inputMode="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX-XXXX"
                value={showCode(code)} onChange={(e) => setCode(e.target.value)} aria-invalid={Boolean(errors.code)} aria-describedby={errors.code ? 'rate-code-error' : undefined} />
              {errors.code ? <p id="rate-code-error" className="mt-1 text-xs text-red-700">{errors.code}</p> : null}
            </div>
            <fieldset>
              <legend className="label">Your rating</legend>
              <div className="mt-1 flex gap-2" role="radiogroup" aria-label="Stars">
                {STAR_VALUES.map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} star${n === 1 ? '' : 's'}, ${STAR_LABEL[n]}`} onClick={() => setStars(n)}
                    className={`h-12 w-12 rounded-md border text-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-maroon-700 ${n <= stars ? 'border-amber-400 bg-amber-100 text-amber-600' : 'border-slate-300 bg-white text-slate-300'}`} data-testid={`star-${n}`}>★</button>
                ))}
              </div>
              <p className="mt-1 text-xs text-slate-600">{stars ? STAR_LABEL[stars] : 'Choose 1 (very poor) to 5 (excellent).'}</p>
              {errors.stars ? <p className="mt-1 text-xs text-red-700">{errors.stars}</p> : null}
            </fieldset>
            <button type="submit" className="btn-primary w-full" disabled={busy} data-testid="rate-submit">{busy ? 'Sending…' : 'Send my rating'}</button>
          </form>
        )}
      </main>
      <PublicFooter />
    </>
  );
}
