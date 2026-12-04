'use client';

import { useEffect, useRef, useState } from 'react';
import { RATING_QR_OPTIONS, buildRatingQrDataUrl } from '../../lib/ui/rating-slip-print.js';

export { RATING_QR_OPTIONS, buildRatingQrDataUrl };

/** A QR code (as an image) for a link. It is made in the browser, so the code in the link never goes to any other service. */
export default function RatingQr({ value, size = 128, onReady }) {
  const [result, setResult] = useState({ forValue: '', src: '' });
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onReadyRef.current = onReady;
  });

  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => {
      if (live) onReadyRef.current?.('');
    });
    if (!value) return () => { live = false; };
    buildRatingQrDataUrl(value, size)
      .then((url) => {
        if (!live) return;
        setResult({ forValue: value, src: url });
        onReadyRef.current?.(url);
      })
      .catch(() => {
        if (!live) return;
        setResult({ forValue: value, src: '' });
        onReadyRef.current?.('');
      });
    return () => { live = false; };
  }, [value, size]);

  const src = result.forValue === value ? result.src : '';
  if (!src) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} width={size} height={size} alt="QR code that opens the rating page with your code filled in" data-testid="rating-qr" />;
}
