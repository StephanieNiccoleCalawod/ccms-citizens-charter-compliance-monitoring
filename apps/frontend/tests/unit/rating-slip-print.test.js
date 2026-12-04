import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  RATING_SLIP_PRINT_FRAME_ID,
  RATING_SLIP_QR_SIZE,
  buildRatingQrDataUrl,
  buildRatingSlipHtml,
  escapeHtml,
  printRatingSlip,
  removeRatingSlipPrintFrame,
} from '../../src/lib/ui/rating-slip-print.js';
import { showCode } from '../../src/lib/ui/ratings.js';

function createMockDocument() {
  const frames = [];

  function removeFrame(frame) {
    const idx = frames.indexOf(frame);
    if (idx !== -1) frames.splice(idx, 1);
  }

  const doc = {
    body: {
      children: frames,
      appendChild(node) {
        frames.push(node);
        return node;
      },
    },
    getElementById(id) {
      return frames.find((f) => f.id === id) ?? null;
    },
    createElement(tag) {
      assert.equal(tag, 'iframe');
      const state = {
        writtenHtml: '',
        decodeGate: null,
        afterprintListeners: [],
        focusCalled: false,
        printCalls: 0,
        rafCount: 0,
      };
      const img = {
        complete: true,
        async decode() {
          await state.decodeGate?.();
        },
      };
      // Letterhead artwork (seal, Bagong Pilipinas, accreditation marks) decodes instantly; only the QR image is
      // gated, since that's the one whose readiness the real code needs to wait on.
      const letterheadImg = { complete: true, async decode() {} };
      const frame = {
        id: '',
        title: '',
        tabIndex: 0,
        attrs: {},
        style: { cssText: '' },
        setAttribute(name, value) {
          this.attrs[name] = value;
        },
        remove() {
          removeFrame(this);
        },
        contentDocument: {
          open() {
            state.writtenHtml = '';
          },
          write(html) {
            state.writtenHtml += html;
          },
          close() {},
          querySelector(selector) {
            return selector === 'img[data-testid="rating-qr"]' ? img : null;
          },
          querySelectorAll() {
            return [letterheadImg, img, letterheadImg, letterheadImg];
          },
        },
        contentWindow: {
          requestAnimationFrame(cb) {
            state.rafCount += 1;
            queueMicrotask(() => cb(state.rafCount));
          },
          addEventListener(event, listener) {
            if (event === 'afterprint') state.afterprintListeners.push(listener);
          },
          focus() {
            state.focusCalled = true;
          },
          print() {
            state.printCalls += 1;
          },
        },
        _state: state,
      };
      return frame;
    },
  };

  return { doc, frames };
}

describe('escapeHtml', () => {
  it('escapes HTML special characters and nullish values safely', () => {
    assert.equal(escapeHtml(`& < > " '`), '&amp; &lt; &gt; &quot; &#39;');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
  });
});

describe('buildRatingQrDataUrl', () => {
  it('produces distinct PNG data URLs for different rating links', async () => {
    const first = await buildRatingQrDataUrl('http://localhost:3000/rate#N8GUMRZ8SZGA', RATING_SLIP_QR_SIZE);
    const second = await buildRatingQrDataUrl('http://localhost:3000/rate#ABCDEFGHJKMN', RATING_SLIP_QR_SIZE);
    assert.ok(first.startsWith('data:image/png;base64,'));
    assert.ok(second.startsWith('data:image/png;base64,'));
    assert.notEqual(first, second);
  });
});

describe('buildRatingSlipHtml', () => {
  it('builds a clean single-sheet white slip with the official PUP QC letterhead, portrait @page and zero app chrome', () => {
    const html = buildRatingSlipHtml({
      formattedCode: 'N8GU-MRZ8-SZGA',
      plainLink: 'http://localhost:3000/rate',
      qrDataUrl: 'data:image/png;base64,AAAA',
    });

    assert.ok(html.startsWith('<!doctype html>'));
    assert.ok(html.includes('<title></title>'));
    assert.ok(html.includes('@page'));
    assert.ok(html.includes('size: portrait;'));
    assert.ok(html.includes('position: static;'));
    assert.ok(html.includes('background: #ffffff;'));
    assert.ok(html.includes('border: 0;'));
    assert.ok(html.includes('box-shadow: none;'));
    assert.ok(html.includes('Tell us how we served you'));
    assert.ok(html.includes('Scan the code, or go to the link below and type your one-time code. It works once. We do not ask for your name or a comment.'));
    assert.ok(html.includes('data-testid="rating-qr"'));
    assert.ok(html.includes('width="240" height="240"'));
    assert.ok(html.includes('data-testid="rating-slip-code">N8GU-MRZ8-SZGA</p>'));
    assert.ok(html.includes('data-testid="rating-slip-link">http://localhost:3000/rate</p>'));
    // The shared official letterhead (same wording as PrintLetterhead.js) is embedded for every slip.
    assert.ok(html.includes('data-testid="print-letterhead-header"'));
    assert.ok(html.includes('data-testid="print-letterhead-footer"'));
    assert.ok(html.includes('OLYTECHNIC <span class="initial">U</span>NIVERSITY'));
    assert.ok(html.includes('/pup-logo.png'));
    assert.ok(html.includes('/1280px-Bagong_Pilipinas_Logo.svg.png'));
    assert.ok(html.includes('/pup-accreditation-marks.png'));
    for (const excluded of ['fixed inset-0', 'ack-print-area', 'Transactions']) {
      assert.equal(html.includes(excluded), false, `unexpected chrome token: ${excluded}`);
    }
  });

  it('has no @page margin and an inset light-gray letterhead divider', () => {
    const html = buildRatingSlipHtml({ formattedCode: 'N8GU-MRZ8-SZGA', plainLink: 'http://localhost:3000/rate', qrDataUrl: 'data:image/png;base64,AAAA' });
    assert.match(html, /@page\s*\{\s*\n\s*size:\s*portrait;\s*\n\s*margin:\s*0;/);
    assert.match(html, /\.print-header::after, \.print-footer::before\s*\{[^}]*left:\s*10mm;[^}]*right:\s*10mm;[^}]*border-bottom:\s*0\.5pt solid #A6A6A6;/s);
    // The letterhead divider stays light gray; the maroon is only on the slip's own title bar (same look as the other slips).
    assert.equal(/\.print-header::after[^}]*#800000/s.test(html), false);
    assert.match(html, /\.rating-slip-heading\s*\{[^}]*background:\s*#800000;/s);
    // The @page margin that used to carry the slip's left/right whitespace now comes from the body padding.
    assert.ok(html.includes('padding: 36mm 10mm 34mm;'));
  });
});

describe('printRatingSlip & removeRatingSlipPrintFrame', () => {
  it('awaits img.decode and two animation frames before calling print, generates QR when omitted, and swaps slips across transactions', async () => {
    const { doc, frames } = createMockDocument();
    const generateCalls = [];
    let releaseDecode;
    const origCreateElement = doc.createElement.bind(doc);
    let activeFrame;
    doc.createElement = (tag) => {
      activeFrame = origCreateElement(tag);
      activeFrame._state.decodeGate = () => new Promise((resolve) => {
        releaseDecode = resolve;
      });
      return activeFrame;
    };

    const firstPrintPromise = printRatingSlip({
      origin: 'http://localhost:3000',
      code: 'N8GU-MRZ8-SZGA',
      generateQr: async (url, size) => {
        generateCalls.push({ url, size });
        return 'data:image/png;base64,QR_TX_1';
      },
      doc,
    });

    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(generateCalls, [{ url: 'http://localhost:3000/rate#N8GUMRZ8SZGA', size: 240 }]);
    assert.equal(frames.length, 1);
    assert.equal(frames[0].id, RATING_SLIP_PRINT_FRAME_ID);
    assert.equal(activeFrame._state.printCalls, 0);

    releaseDecode();
    await firstPrintPromise;

    assert.equal(activeFrame._state.rafCount >= 2, true);
    assert.equal(activeFrame._state.focusCalled, true);
    assert.equal(activeFrame._state.printCalls, 1);
    assert.ok(activeFrame._state.writtenHtml.includes('N8GU-MRZ8-SZGA'));
    assert.ok(activeFrame._state.writtenHtml.includes('data:image/png;base64,QR_TX_1'));

    // Second transaction prints without calling generateQr when qrDataUrl is precomputed, replacing prior iframe.
    doc.createElement = (tag) => origCreateElement(tag);
    await printRatingSlip({
      origin: 'http://localhost:3000',
      code: 'ABCD-EFGH-JKMN',
      qrDataUrl: 'data:image/png;base64,QR_TX_2',
      generateQr: async () => {
        throw new Error('should not regenerate when qrDataUrl is supplied');
      },
      doc,
    });

    assert.equal(frames.length, 1);
    const secondHtml = frames[0]._state.writtenHtml;
    assert.ok(secondHtml.includes(showCode('ABCD-EFGH-JKMN')));
    assert.ok(secondHtml.includes('data:image/png;base64,QR_TX_2'));
    assert.ok(secondHtml.includes('http://localhost:3000/rate'));
    assert.equal(secondHtml.includes('N8GU-MRZ8-SZGA'), false);
    assert.equal(secondHtml.includes('QR_TX_1'), false);

    // afterprint removes the isolated iframe
    for (const listener of frames[0]._state.afterprintListeners) listener();
    assert.equal(frames.length, 0);

    // removeRatingSlipPrintFrame removes an existing frame cleanly
    await printRatingSlip({
      origin: 'http://localhost:3000',
      code: 'WXYZ-2345-6789',
      qrDataUrl: 'data:image/png;base64,QR_TX_3',
      doc,
    });
    assert.equal(frames.length, 1);
    removeRatingSlipPrintFrame(doc);
    assert.equal(frames.length, 0);
  });
});

describe('RatingCodePanel print integration (source check)', () => {
  it('uses isolated printRatingSlip with unmount cleanup and avoids legacy ack-print-area or window.print', () => {
    const panel = readFileSync(new URL('../../src/components/ratings/RatingCodePanel.js', import.meta.url), 'utf8');
    assert.equal(panel.includes('window.print'), false);
    assert.equal(panel.includes('ack-print-area'), false);
    assert.equal(panel.includes('print:block'), false);
    assert.match(panel, /import\s+\{[^}]*printRatingSlip[^}]*removeRatingSlipPrintFrame[^}]*\}\s+from\s+['"][^'"]*rating-slip-print\.js['"]/);
    assert.match(panel, /printRatingSlip\(\{/);
    assert.match(panel, /removeRatingSlipPrintFrame\(\)/);
  });
});
