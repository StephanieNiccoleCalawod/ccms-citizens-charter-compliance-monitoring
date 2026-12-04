import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  QUEUE_QR_CANVAS,
  QUEUE_QR_CAPTION,
  publicQueueTakeUrl,
  queueQrFilename,
  wrapQrTextLines,
} from '../../src/lib/ui/queue-qr.js';

const read = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');

describe('Queue QR PNG helper and console button wiring', () => {
  it('builds the same /queue/take?office= URL used by the TV display and generates office-specific PNG filenames', () => {
    assert.equal(publicQueueTakeUrl(' PUP-ACAD ', 'http://localhost:3000/'), 'http://localhost:3000/queue/take?office=PUP-ACAD');
    assert.equal(publicQueueTakeUrl('', 'http://localhost:3000'), '');

    assert.equal(queueQrFilename('PUP-ACAD', 'Campus Academic Office'), 'acad-queue-qr.png');
    assert.equal(queueQrFilename('PUP-REG', "Campus Registrar's Office"), 'reg-queue-qr.png');
    assert.equal(queueQrFilename('PUP-ADMREG', 'Campus Admission and Registration Section'), 'admreg-queue-qr.png');
    assert.equal(queueQrFilename('', 'University Library'), 'lib-queue-qr.png');
  });

  it('wraps long office names onto at most three lines without overflowing card bounds', () => {
    const lines = wrapQrTextLines(
      'Office of Scholarship and Financial Assistance',
      180,
      (text) => text.length * 10,
      3,
    );
    assert.deepEqual(lines, ['Office of', 'Scholarship and', 'Financial']);
  });

  it('renders black-on-white QR poster metadata and exposes Download Queue QR Code on the Queue toolbar', () => {
    const qrHelper = read('lib/ui/queue-qr.js');
    const officeQr = read('components/offices/OfficeQr.js');
    const queuePanel = read('components/queue/QueuePanel.js');

    assert.equal(QUEUE_QR_CAPTION, 'Scan to get a queue number');
    assert.ok(QUEUE_QR_CANVAS.margin >= 4);
    assert.match(qrHelper, /dark: '#000000', light: '#FFFFFF'/);

    assert.match(officeQr, /publicQueueTakeUrl/);
    assert.match(queuePanel, /variant="outline"/);
    assert.match(queuePanel, /leadingIcon=\{<DownloadIcon \/>\}/);
    assert.match(queuePanel, /data-testid="queue-download-qr"/);
    assert.match(queuePanel, /Download Queue QR Code/);
    assert.match(queuePanel, /downloadQueueQrPng\(/);
    assert.match(queuePanel, /officeCode: resolvedOffice\.office_code/);
    assert.match(queuePanel, /officeName: resolvedOffice\.office_name/);
  });
});
