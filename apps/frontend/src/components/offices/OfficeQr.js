'use client';

import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { publicQueueTakeUrl } from '../../lib/ui/queue-qr.js';

/**
 * Service-First Ticketing: a QR code for this office's public ticket-taking page (/queue/take?office=<code>),
 * made in the browser cleanly - the code never goes to any other service. Scanning it pre-fills
 * the service search to this office's services; the client still picks a service, never an office.
 */
export default function OfficeQr({
  officeCode,
  size = 128,
  margin = 2,
  className = '',
  showFallback = false,
}) {
  const [result, setResult] = useState({ forValue: '', status: 'idle', src: '' });
  const cleanCode = typeof officeCode === 'string' ? officeCode.trim() : '';
  const value = (cleanCode && typeof window !== 'undefined')
    ? publicQueueTakeUrl(cleanCode, window.location.origin)
    : '';

  useEffect(() => {
    if (!value) return undefined;
    let live = true;
    QRCode.toDataURL(value, {
      width: size,
      margin,
      errorCorrectionLevel: 'M',
      color: { dark: '#111827', light: '#FFFFFF' },
    })
      .then((url) => {
        if (live) setResult({ forValue: value, status: 'ready', src: url });
      })
      .catch(() => {
        if (live) setResult({ forValue: value, status: 'error', src: '' });
      });
    return () => { live = false; };
  }, [value, size, margin]);

  if (!cleanCode) {
    if (!showFallback) return null;
    return (
      <div
        data-testid="office-qr-fallback"
        role="status"
        className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-xs font-medium text-slate-700"
      >
        <p className="font-semibold text-slate-900">QR configuration is unavailable for this office.</p>
        <p className="mt-1 text-slate-600">Visit /queue/take to get a ticket.</p>
      </div>
    );
  }

  if (result.forValue === value && result.status === 'error') {
    if (!showFallback) return null;
    return (
      <div
        data-testid="office-qr-fallback"
        role="status"
        className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-xs font-medium text-slate-700"
      >
        <p className="font-semibold text-slate-900">QR code could not be generated right now.</p>
        <p className="mt-1 text-slate-600">Visit /queue/take on your phone browser.</p>
      </div>
    );
  }

  const src = result.forValue === value && result.status === 'ready' ? result.src : '';
  if (!src) {
    if (!showFallback) return null;
    return (
      <div
        data-testid="office-qr-loading"
        aria-busy="true"
        className={`aspect-square w-[clamp(136px,17vh,196px)] animate-pulse rounded-lg bg-slate-100 ${className}`.trim()}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      width={size}
      height={size}
      alt={`QR code that opens the ticket page for office ${cleanCode}`}
      className={className}
      data-testid="office-qr"
    />
  );
}
