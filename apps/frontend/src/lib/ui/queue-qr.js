import QRCode from 'qrcode';
import { shortOfficeCode } from './queue.js';

export const QUEUE_QR_CAPTION = 'Scan to get a queue number';
export const QUEUE_QR_CANVAS = Object.freeze({ width: 1200, height: 1500, qrSize: 720, qrY: 380, margin: 4 });

/** Builds the public /queue/take?office=<code> URL encoded inside both the TV display QR and downloadable PNG. */
export function publicQueueTakeUrl(officeCode, origin = '') {
  const cleanCode = typeof officeCode === 'string' ? officeCode.trim() : '';
  if (!cleanCode) return '';
  const base = typeof origin === 'string' ? origin.trim().replace(/\/+$/, '') : '';
  return `${base}/queue/take?office=${encodeURIComponent(cleanCode)}`;
}

/** Office-specific PNG filename such as `acad-queue-qr.png`. */
export function queueQrFilename(officeCode, officeName = '') {
  const raw = typeof officeCode === 'string' ? officeCode.trim().toLowerCase() : '';
  const stripped = raw.startsWith('pup-') ? raw.slice(4) : raw;
  const fallback = shortOfficeCode(officeCode, officeName).toLowerCase();
  const slugSource = stripped || fallback || 'office';
  const slug = slugSource.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'office';
  return `${slug}-queue-qr.png`;
}

/** Wraps long office titles onto multiple lines within `maxWidth` so text never crowds or clips the QR code. */
export function wrapQrTextLines(text, maxWidth, measureWidth, maxLines = 3) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || measureWidth(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    lines.push(current);
    if (lines.length >= maxLines) {
      return lines;
    }
    current = word;
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

/** Renders a print-ready black-on-white PNG card containing the office name, QR code, and scan caption. */
export async function renderQueueQrPngBlob({ officeCode, officeName, origin }) {
  const targetUrl = publicQueueTakeUrl(officeCode, origin);
  if (!targetUrl) throw new Error('Select an office with a valid code before downloading the QR code.');
  if (typeof document === 'undefined') throw new Error('QR PNG rendering requires a browser canvas.');

  const { width, height, qrSize, qrY, margin } = QUEUE_QR_CANVAS;
  const poster = document.createElement('canvas');
  poster.width = width;
  poster.height = height;
  const ctx = poster.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Thin outer frame kept far away from the QR quiet zone so printed posters look crisp.
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 4;
  ctx.strokeRect(48, 48, width - 96, height - 96);

  const label = String(officeName ?? '').trim() || String(officeCode ?? '').trim();
  ctx.fillStyle = '#111827';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 54px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  const titleLines = wrapQrTextLines(label, width - 200, (t) => ctx.measureText(t).width, 3);
  const lineHeight = 68;
  const headerCenterY = 215;
  const firstLineY = headerCenterY - ((titleLines.length - 1) * lineHeight) / 2;
  titleLines.forEach((line, index) => {
    ctx.fillText(line, width / 2, firstLineY + index * lineHeight);
  });

  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, targetUrl, {
    width: qrSize,
    margin,
    errorCorrectionLevel: 'M',
    color: { dark: '#000000', light: '#FFFFFF' },
  });
  const qrX = Math.round((width - qrCanvas.width) / 2);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qrCanvas, qrX, qrY);

  ctx.fillStyle = '#000000';
  ctx.font = '700 46px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  ctx.fillText(QUEUE_QR_CAPTION, width / 2, qrY + qrCanvas.height + 140);

  return new Promise((resolve, reject) => {
    poster.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode Queue QR PNG.'));
    }, 'image/png');
  });
}

/** Triggers a browser PNG download for the active office's Queue QR code. */
export async function downloadQueueQrPng({ officeCode, officeName, origin }) {
  const filename = queueQrFilename(officeCode, officeName);
  const targetUrl = publicQueueTakeUrl(officeCode, origin);
  const blob = await renderQueueQrPngBlob({ officeCode, officeName, origin });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  return { filename, url: targetUrl, blob };
}
