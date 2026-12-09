// DEF-07: one loaded monospace font (font-code) for identifiers only; every other number uses tabular-nums.
import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(js|jsx|css)$/.test(name)) out.push(p);
  }
  return out;
}

describe('DEF-07 fonts', () => {
  it('no file in src uses font-mono (the browser default monospace)', () => {
    const hits = walk(join(root, 'src')).filter((f) => /\bfont-mono\b/.test(readFileSync(f, 'utf8')));
    assert.deepEqual(hits, []);
  });
  it('font-code is backed by a font loaded with next/font, with system monospace only as a fallback', () => {
    const layout = read('src/app/layout.js');
    assert.match(layout, /JetBrains_Mono\(\{[^)]*variable: '--font-jetbrains-mono'/);
    assert.ok(layout.includes('${jetBrainsMono.variable}'));
    assert.match(read('src/app/globals.css'), /--font-code: var\(--font-jetbrains-mono\), ui-monospace/);
  });
  it('identifiers use font-code', () => {
    const uses = {
      'src/components/transactions/StartTransactionForm.js': 'data-testid="tracking-no"',
      'src/components/transactions/TransactionDetail.js': 'data-testid="tracking-no"',
      'src/components/transactions/AcknowledgementSlip.js': 'data-testid="ack-rating-code"',
      'src/components/complaints/ReferenceNotice.js': 'data-testid="complaint-reference"',
      'src/components/ratings/RatingCodePanel.js': 'data-testid="rating-code"',
      'src/components/transactions/ReceiptPanel.js': 'data-testid="receipt-or"',
      'src/components/transactions/RegistryPicker.js': '{value.record.student_number}',
      'src/components/queue/TakeTicketForm.js': 'data-testid="ticket-number"',
      'src/components/queue/QueuePanel.js': '{item.ticket_no}',
    };
    for (const [file, marker] of Object.entries(uses)) {
      const src = read(file);
      const at = src.indexOf(marker);
      assert.ok(at > -1, `${file}: ${marker}`);
      assert.match(src.slice(Math.max(0, at - 250), at + 60), /font-code/, file);
    }
  });
});
