import { Errors, recordAudit } from 'ccms-shared';
import { MSG, lockCalendar, newId, requireDate } from './calendar-rules.js';
import { TermDate } from '../entities/index.js';
import { kickOutbox } from '../outbox.js';
import { kickSync } from '../outbox.js';
import { enqueueSync } from './sync.js';
import { termsEnabled } from './sms-terms-client.js';
import { smsTermCode } from './sms-snapshot.js';

/** While SMS_TERMS_ENABLED=true the Syllabus Management System owns the terms: Core does not add or edit its own. */
export function assertTermsEditable(env = process.env) {
  if (termsEnabled(env)) throw Errors.conflict('Academic terms come from the Syllabus Management System (SMS) and cannot be changed here', 'TERMS_OWNED_BY_SMS');
}

export function toTermDto(row) {
  return {
    term_id: row.termId,
    term_name: row.termName,
    academic_year: row.academicYear ?? null,
    start_date: row.startDate,
    end_date: row.endDate,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

export function parseTermInput(body) {
  const details = {};
  const termName = typeof body.term_name === 'string' ? body.term_name.trim() : '';
  if (!termName) details.term_name = 'Term name is required';
  else if (termName.length > 100) details.term_name = 'Term name must be 100 characters or fewer';
  const startDate = requireDate(body.start_date, 'start_date', 'Start date', details);
  const endDate = requireDate(body.end_date, 'end_date', 'End date', details);
  if (Object.keys(details).length) throw Errors.validation('Please correct the highlighted fields', details);
  if (endDate <= startDate) {
    throw Errors.validation(MSG.TERM_END_AFTER_START, { end_date: MSG.TERM_END_AFTER_START });
  }
  return { termName, startDate, endDate };
}

const overlapError = () => Errors.conflict(MSG.TERM_OVERLAP, 'TERM_OVERLAP');

async function assertNotRemoved(manager, name) {
  const code = smsTermCode(name);
  if (!code) return;
  const rows = await manager.query('SELECT 1 FROM sms_term_removal_markers WHERE term_code=$1', [code]);
  if (rows.length) throw Errors.conflict('A removed SMS term requires an agreed restoration procedure', 'SMS_TERM_REMOVAL_RECORDED');
}

async function assertNoOverlap(manager, { startDate, endDate }, exceptId = null) {
  // End dates are inclusive: terms that share even one day overlap.
  const qb = manager
    .getRepository(TermDate)
    .createQueryBuilder('t')
    .where('t.archivedAt IS NULL AND t.startDate <= :endDate AND t.endDate >= :startDate', { startDate, endDate });
  if (exceptId) qb.andWhere('t.termId <> :exceptId', { exceptId });
  if ((await qb.getCount()) > 0) throw overlapError();
}

const isExclusionViolation = (err) => (err?.code ?? err?.driverError?.code) === '23P01';

function audit(manager, actor, action, before, after, ipAddress) {
  const term = after ?? before;
  return recordAudit(manager, {
    actor,
    action,
    entityType: 'term_date',
    entityId: term.term_id,
    officeId: null,
    before,
    after,
    ipAddress,
  });
}

async function findOrFail(manager, id) {
  const row = await manager.getRepository(TermDate).findOneBy({ termId: id });
  if (!row || row.archivedAt) throw Errors.notFound('Term not found', 'TERM_NOT_FOUND');
  return row;
}

export async function listTerms(dataSource) {
  const rows = await dataSource.getRepository(TermDate).createQueryBuilder('t').where('t.archivedAt IS NULL').orderBy('t.startDate','ASC').getMany();
  return rows.map(toTermDto);
}

// fromSms: the import of the terms SMS owns (sms-terms-import.js) is the only caller allowed past the ownership check.
// inTransaction(manager, term) runs inside the same transaction, so what it queues is saved or lost together with the term.
export async function createTerm(dataSource, actor, body, { ipAddress, env = process.env, fromSms = false, inTransaction = null } = {}) {
  if (!fromSms) assertTermsEditable(env);
  const input = parseTermInput(body);
  if (fromSms) input.academicYear = typeof body.academic_year === 'string' ? body.academic_year.trim() || null : null;
  try {
    const dto = await dataSource.transaction(async (manager) => {
      await lockCalendar(manager);
      await assertNotRemoved(manager, input.termName);
      await assertNoOverlap(manager, input);
      const termId = newId();
      await manager.getRepository(TermDate).insert({ termId, ...input });
      const created = toTermDto(await findOrFail(manager, termId));
      await audit(manager, actor, 'TERM_ADDED', null, created, ipAddress);
      await enqueueSync(manager, {
        eventType: 'TERM_ADDED',
        entityType: 'term_date',
        entityId: termId,
        data: { term: created },
        consumers: ['AUDIT'], // FMS receives calendar data only; terms go to Audit
      });
      if (inTransaction) await inTransaction(manager, created);
      return created;
    });
    kickOutbox();
    kickSync();
    return dto;
  } catch (err) {
    if (isExclusionViolation(err)) throw overlapError();
    throw err;
  }
}

export async function updateTerm(dataSource, actor, id, body, { ipAddress, env = process.env, fromSms = false, inTransaction = null } = {}) {
  if (!fromSms) assertTermsEditable(env);
  const input = parseTermInput(body);
  if (fromSms) input.academicYear = typeof body.academic_year === 'string' ? body.academic_year.trim() || null : null;
  try {
    const dto = await dataSource.transaction(async (manager) => {
      await lockCalendar(manager);
      await assertNotRemoved(manager, input.termName);
      const before = toTermDto(await findOrFail(manager, id));
      if (before.term_name === input.termName && before.start_date === input.startDate && before.end_date === input.endDate
        && (!fromSms || before.academic_year === input.academicYear)) {
        return before;
      }
      await assertNoOverlap(manager, input, id);
      await manager.getRepository(TermDate).update({ termId: id }, input);
      const after = toTermDto(await findOrFail(manager, id));
      await audit(manager, actor, 'TERM_UPDATED', before, after, ipAddress);
      await enqueueSync(manager, {
        eventType: 'TERM_UPDATED',
        entityType: 'term_date',
        entityId: id,
        data: { term: after, previous: before },
        consumers: ['AUDIT'],
      });
      if (inTransaction) await inTransaction(manager, after);
      return after;
    });
    kickOutbox();
    kickSync();
    return dto;
  } catch (err) {
    if (isExclusionViolation(err)) throw overlapError();
    throw err;
  }
}
