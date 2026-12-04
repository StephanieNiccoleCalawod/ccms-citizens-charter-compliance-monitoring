// Draft reports are disposable, but published reports are an official record. Keep raw DELETE denied to the
// runtime role and expose only these SECURITY DEFINER functions, each of which can remove a row while it is DRAFT.
export const DELETE_DRAFT_REPORTS_FUNCTION_SQL = [
  `CREATE OR REPLACE FUNCTION delete_draft_report(target_id uuid)
   RETURNS boolean
   LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
   DECLARE removed boolean;
   BEGIN
     DELETE FROM reports WHERE report_id = target_id AND status = 'DRAFT' RETURNING true INTO removed;
     RETURN COALESCE(removed, false);
   END
   $fn$`,
  `CREATE OR REPLACE FUNCTION delete_personal_draft_report(target_id uuid)
   RETURNS boolean
   LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
   DECLARE removed boolean;
   BEGIN
     DELETE FROM personal_reports WHERE report_id = target_id AND status = 'DRAFT' RETURNING true INTO removed;
     RETURN COALESCE(removed, false);
   END
   $fn$`,
];

export const DELETE_DRAFT_REPORTS_GRANTS_SQL = [
  'REVOKE ALL ON FUNCTION delete_draft_report(uuid) FROM PUBLIC',
  'REVOKE ALL ON FUNCTION delete_personal_draft_report(uuid) FROM PUBLIC',
  'GRANT EXECUTE ON FUNCTION delete_draft_report(uuid) TO ccms_logs_writer',
  'GRANT EXECUTE ON FUNCTION delete_personal_draft_report(uuid) TO ccms_logs_writer',
];

export class DeleteDraftReports1796600000000 {
  name = 'DeleteDraftReports1796600000000';

  async up(runner) {
    for (const sql of DELETE_DRAFT_REPORTS_FUNCTION_SQL) await runner.query(sql);
    for (const sql of DELETE_DRAFT_REPORTS_GRANTS_SQL) await runner.query(sql);
  }

  async down(runner) {
    await runner.query('DROP FUNCTION IF EXISTS delete_personal_draft_report(uuid)');
    await runner.query('DROP FUNCTION IF EXISTS delete_draft_report(uuid)');
  }
}
