// DEF-14: the character counters read the same constant the services check.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TEXT_LIMITS } from '../src/text-limits.js';

describe('shared text limits', () => {
  it('lists every limit as a positive whole number and cannot be changed at run time', () => {
    for (const [name, value] of Object.entries(TEXT_LIMITS)) assert.ok(Number.isInteger(value) && value > 0, name);
    assert.throws(() => { 'use strict'; TEXT_LIMITS.complaintReply = 1; }, TypeError);
  });
  it('keeps the values the database columns are sized for', () => {
    assert.equal(TEXT_LIMITS.complaintDescription, 2000);
    assert.equal(TEXT_LIMITS.complaintReply, 2000);
    assert.equal(TEXT_LIMITS.complaintEmail, 254);
  });
});
