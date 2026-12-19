// REV-06: the ten notice types shared by Identity, Operations and Oversight.
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  NOTICE_EMAIL_STATUS_LIST,
  NOTICE_TYPES,
  NOTICE_TYPE_LIST,
  OPERATIONS_NOTICE_TYPES,
  OVERSIGHT_NOTICE_TYPES,
  allNoticeEmailsOn,
  emailEnabledMap,
  isNoticeKey,
  isNoticeType,
} from '../src/index.js';

describe('REV-06 notice types', () => {
  it('are exactly the ten agreed names, each equal to its key', () => {
    assert.deepEqual([...NOTICE_TYPE_LIST].sort(), ['ACCESS_DECISION', 'BUSY_DAY', 'CALENDAR_CHANGE', 'COMPLAINT_ACKNOWLEDGED', 'COMPLAINT_RESOLVED', 'HIGH_RISK', 'MANY_HIGH_RISK', 'OVERDUE', 'STAFF_REPORT', 'TIME_80']);
    for (const [key, value] of Object.entries(NOTICE_TYPES)) assert.equal(key, value);
  });

  it('split between the two sending services with no overlap and nothing left out', () => {
    assert.deepEqual([...OPERATIONS_NOTICE_TYPES, ...OVERSIGHT_NOTICE_TYPES].sort(), [...NOTICE_TYPE_LIST].sort());
    assert.equal(OPERATIONS_NOTICE_TYPES.filter((type) => OVERSIGHT_NOTICE_TYPES.includes(type)).length, 0);
  });

  it('are frozen', () => {
    assert.throws(() => { 'use strict'; NOTICE_TYPES.OVERDUE = 'x'; });
    assert.throws(() => NOTICE_TYPE_LIST.push('X'));
  });

  it('the statuses are the five agreed ones', () => {
    assert.deepEqual([...NOTICE_EMAIL_STATUS_LIST].sort(), ['FAILED', 'NO_EMAIL', 'PENDING', 'SENT', 'SKIPPED_OFF']);
  });

  it('isNoticeType and isNoticeKey accept the real names and keys and refuse the rest', () => {
    assert.equal(isNoticeType('TIME_80'), true);
    for (const bad of ['DEADLINE', 'time_80', '', null, undefined, 7, {}]) assert.equal(isNoticeType(bad), false, String(bad));
    for (const ok of ['complaint:abc:RESOLVED', 'access:11111111-1111-4111-8111-111111111111', 'deadline:tx-1:1', 'many_high_risk:office-1:2']) assert.equal(isNoticeKey(ok), true, ok);
    for (const bad of ['', 'nokind', 'Complaint:x', 'a:' + 'x'.repeat(151), null, 5]) assert.equal(isNoticeKey(bad), false, String(bad));
  });

  it('emailEnabledMap: no rows means every type on; only an explicit false turns one off; unknown types are ignored', () => {
    assert.deepEqual(emailEnabledMap(), allNoticeEmailsOn());
    assert.deepEqual(emailEnabledMap([]), allNoticeEmailsOn());
    const map = emailEnabledMap([
      { noticeType: 'HIGH_RISK', emailEnabled: false },
      { noticeType: 'OVERDUE', emailEnabled: true },
      { noticeType: 'DEADLINE', emailEnabled: false },
      { noticeType: 'BUSY_DAY', emailEnabled: 'no' },
    ]);
    assert.equal(map.HIGH_RISK, false);
    assert.equal(map.OVERDUE, true);
    assert.equal(map.BUSY_DAY, true);
    assert.equal(Object.hasOwn(map, 'DEADLINE'), false);
    assert.deepEqual(Object.keys(map).sort(), [...NOTICE_TYPE_LIST].sort());
  });
});
