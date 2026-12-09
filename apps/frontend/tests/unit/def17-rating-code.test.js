// DEF-17: the rating code panel makes the code hard to miss (source checks, not a browser).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { showCode } from '../../src/lib/ui/ratings.js';

const panel = readFileSync(new URL('../../src/components/ratings/RatingCodePanel.js', import.meta.url), 'utf8');

describe('DEF-17 rating code panel', () => {
  it('a maroon-tinted block headed "Give this code to the client"', () => {
    assert.ok(panel.includes('border-maroon-700 bg-maroon-50'));
    assert.ok(panel.includes('>Give this code to the client</p>'));
  });
  it('the code is 30px bold font-code, grouped XXXX-XXXX-XXXX', () => {
    assert.match(panel, /font-code text-\[30px\] font-bold/);
    assert.ok(panel.includes('{showCode(current.code)}\n') || panel.includes('{showCode(current.code)}\r\n'));
    assert.equal(showCode('ABCDEFGHJKMN'), 'ABCD-EFGH-JKMN');
  });
  it('Print rating slip is the primary button; Copy code is secondary; "It works once."', () => {
    assert.match(panel, /className="btn-primary" onClick=\{handlePrint\}[^>]*data-testid="rating-print"/);
    assert.ok(panel.includes('data-testid="rating-copy">Copy code</button>'));
    assert.ok(panel.includes('<strong>It works once.</strong>'));
  });
  it('a used code is dimmed with a Used badge and no primary button', () => {
    assert.ok(panel.includes("current.used ? 'border-slate-200 bg-slate-50 text-slate-500'"));
    assert.ok(panel.includes('<StatusBadge variant="inactive" data-testid="rating-code-used">Used</StatusBadge>'));
    assert.ok(panel.includes('{!current.used && origin ? (\n') || panel.includes('{!current.used && origin ? (\r\n'));
  });
  it('keeps every data-testid', () => {
    for (const id of ['rating-code-panel', 'rating-code', 'rating-print', 'rating-slip', 'rating-slip-code', 'rating-slip-link']) assert.ok(panel.includes(`data-testid="${id}"`), id);
  });
});
