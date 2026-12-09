'use client';

import { firstInvalidIn, resubmitForm, showActionFailure, showActionSuccess, showInvalidForm } from '../../lib/ui/action-result.js';
import { sortNewestFirst } from '../../lib/ui/newest-first.js';
import SubmitButton from '../../components/ui/SubmitButton.js';
import { notify } from '../../lib/ui/notify.js';
import { CONFIRM } from '../../lib/ui/tier1-confirm.js';
import { saveFailureMessage, savedMessage } from '../../lib/ui/save-feedback.js';
import SearchInput from '../../components/forms/SearchInput.js';
import FilterBar from '../../components/forms/FilterBar.js';
import Button from '../../components/ui/Button.js';
import { RequiredLegend, RequiredMark } from '../../components/forms/Field.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ROLES } from 'ccms-shared/roles';
import AppShell from '../../components/layout/AppShell.js';
import ConfirmDialog from '../../components/dialogs/ConfirmDialog.js';
import DiscardChangesDialog from '../../components/dialogs/DiscardChangesDialog.js';
import ErrorBanner from '../../components/feedback/ErrorBanner.js';
import TableShell, { Table, Th } from '../../components/ui/TableShell.js';
import OfficeCodeField from '../../components/forms/OfficeCodeField.js';
import Modal from '../../components/modals/Modal.js';
import RowActionMenu from '../../components/ui/RowActionMenu.js';
import StatusBadge from '../../components/ui/StatusBadge.js';
import TableState from '../../components/ui/TableState.js';
import InstitutionCodePanel from '../../components/offices/InstitutionCodePanel.js';
import OfficeQr from '../../components/offices/OfficeQr.js';
import BrandMark from '../../components/ui/BrandMark.js';
import { CATALOGUE_SETTINGS_API, OFFICES_API, clearCatalogueCache } from '../../lib/api/catalogue.js';
import { apiFetch } from '../../lib/auth/session.js';
import { INSTITUTION_UNAVAILABLE_MESSAGE, officeCodeProblem, officePart, officeRequestBody, officeSaveError } from '../../lib/ui/office-code.js';
import { BRAND } from '../../lib/constants/brand.js';
import { useFormDirty } from '../../lib/ui/useFormDirty.js';
import { useDiscardGuard } from '../../lib/ui/useDiscardGuard.js';

// office_code in this form is the OFFICE PART ("OSAS"); Core builds the full code "PUP-OSAS" from the institution code and sends it back.
// currentCode: an existing office whose saved code does not start with the institution code yet (shown as a note).
const EMPTY_FORM = { office_code: '', office_name: '', currentCode: null };

export function OfficesManager() {
  const [state, setState] = useState({ loading: true, items: [], error: null });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active'); // '' = all, 'active' (default), 'inactive'
  const [settings, setSettings] = useState({ loading: true, code: null, error: null }); // the institution code, from Core
  const [form, setForm] = useState(null); // { id?, office_code (the office part), office_name, currentCode }
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const busyRef = useRef(false); // set synchronously, so a double click cannot send two requests
  const [confirm, setConfirm] = useState(null); // office being deactivated
  const [qrOffice, setQrOffice] = useState(null); // office whose ticket-taking QR is shown
  const formDirty = useFormDirty(form);
  const formGuard = useDiscardGuard(formDirty, () => setForm(null));

  const reload = useCallback(async () => {
    try {
      const data = await apiFetch(OFFICES_API);
      setState({ loading: false, items: data.items, error: null });
    } catch (err) {
      setState((current) => ({ ...current, loading: false, error: err.message }));
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  // The institution code comes from Core. Nothing is assumed: while it is unknown or unavailable, offices cannot be added or edited.
  const loadSettings = useCallback(async () => {
    setSettings((current) => ({ ...current, loading: true, error: null }));
    try {
      const data = await apiFetch(CATALOGUE_SETTINGS_API);
      setSettings({ loading: false, code: data?.settings?.institution_code ?? null, error: null });
    } catch (err) {
      setSettings({ loading: false, code: null, error: err.status === 403 ? err.message : INSTITUTION_UNAVAILABLE_MESSAGE });
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const prefix = settings.code; // null until Core has one

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    // Newest first (by created_at), so an office that was just added is the first row.
    return sortNewestFirst(state.items).filter(
      (o) =>
        (status === '' || (status === 'active') === o.is_active) &&
        (!term || o.office_code.toLowerCase().includes(term) || o.office_name.toLowerCase().includes(term)),
    );
  }, [state.items, search, status]);

  function openForm(office) {
    setFieldErrors({});
    if (!prefix) return; // Core cannot build a code without the institution code
    if (!office) {
      setForm({ ...EMPTY_FORM });
      return;
    }
    // Edit only the office part of "PUP-OSAS", so saving never writes the institution code twice.
    const part = officePart(prefix, office.office_code);
    setForm({ id: office.office_id, office_code: part ?? '', office_name: office.office_name, currentCode: part === null ? office.office_code : null });
  }

  async function save(event) {
    event.preventDefault();
    if (busyRef.current) return; // one request at a time
    const problem = officeCodeProblem(prefix, form.office_code);
    if (problem) {
      setFieldErrors({ office_code: problem });
      showInvalidForm({ title: 'Unable to save office', focus: 'office_code' });
      return;
    }
    busyRef.current = true;
    setSaving(true);
    setFieldErrors({});
    try {
      const body = officeRequestBody(form.office_code, form.office_name); // { office_abbr, office_name }: Core builds the full code
      if (form.id) await apiFetch(`${OFFICES_API}/${form.id}`, { method: 'PUT', body });
      else await apiFetch(OFFICES_API, { method: 'POST', body });
      clearCatalogueCache();
      setForm(null);
      // Only after the server confirmed it: one result dialog.
      showActionSuccess({ title: form.id ? 'Office updated' : 'Office created', message: `${form.office_name.trim()} was saved.` });
      await reload();
    } catch (err) {
      // The service answers 409 for a code or name already in use, 400 with the field that is wrong, 409 when the institution code is
      // missing or the code cannot change; officeSaveError turns those, 403 and network or server failures into plain messages.
      const { fieldErrors: fields, message } = officeSaveError(err, prefix);
      setFieldErrors(fields);
      // The form stays open with what was typed; an uncertain creation must be checked manually.
      showActionFailure({
        title: 'Unable to save office',
        err: Object.keys(fields).length ? { ...err, message: err?.message, details: fields } : err,
        message,
        focus: firstInvalidIn('office-form'),
        retry: resubmitForm('office-form'),
      });
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  }

  async function setActive(office, active) {
    if (busyRef.current) return;
    busyRef.current = true;
    setSaving(true);
    try {
      await apiFetch(`${OFFICES_API}/${office.office_id}/${active ? 'reactivate' : 'deactivate'}`, { method: 'PATCH' });
      clearCatalogueCache();
      setConfirm(null);
      notify.success(savedMessage('Office', active ? 'reactivated' : 'deactivated'));
      await reload();
    } catch (err) {
      setConfirm(null);
      notify.error(saveFailureMessage(err, err.message));
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  }

  return (
    <>
    <div className={qrOffice ? 'space-y-4 print:hidden' : 'space-y-4'}>
      <ErrorBanner message={state.error} onDismiss={() => setState((s) => ({ ...s, error: null }))} />

      <InstitutionCodePanel
        settings={settings}
        onRetry={loadSettings}
        onSaved={(code) => setSettings({ loading: false, code, error: null })}
      />

      <FilterBar
        label="Office filters"
        dirty={Boolean(search.trim() || status !== 'active')}
        onClear={() => {
          setSearch('');
          setStatus('active');
        }}
        actions={
          <Button
            className="w-full sm:w-auto"
            onClick={() => openForm(null)}
            disabled={!prefix}
            title={prefix ? undefined : 'Set the institution code first'}
          >
            + Add Office
          </Button>
        }
      >
        <div className="w-full sm:w-72">
          <label className="label" htmlFor="office-search">
            Search office
          </label>
          <SearchInput id="office-search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="w-full sm:w-40">
          <label className="label" htmlFor="office-status">
            Status
          </label>
          <select id="office-status" className="input select-chevron" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
      </FilterBar>

      <TableShell>
        <Table
          busy={state.loading}
          head={
            <tr>
              <Th>Office name</Th>
              <Th>Office code</Th>
              <Th>Status</Th>
              <Th align="right">Actions</Th>
            </tr>
          }
        >
              {state.loading ? (
                <TableState colSpan={4} kind="loading">Loading offices…</TableState>
              ) : state.error && state.items.length === 0 ? (
                <TableState colSpan={4} kind="error">{state.error}</TableState>
              ) : visible.length === 0 ? (
                state.items.length === 0 ? (
                  <TableState
                    colSpan={4}
                    icon="building"
                    title="No Offices Yet"
                    actionLabel={prefix ? '+ Add Office' : null}
                    onAction={prefix ? () => openForm(null) : null}
                    actionVariant="primary"
                  >
                    No offices yet. Add the first office from the Citizen’s Charter.
                  </TableState>
                ) : (
                  <TableState
                    colSpan={4}
                    variant="search"
                    title="No Matching Offices Found"
                    actionLabel="Clear Filters"
                    onAction={() => { setSearch(''); setStatus('active'); }}
                  >
                    No offices match your search or filter.
                  </TableState>
                )
              ) : (
                visible.map((office) => (
                  <tr key={office.office_id} className={`tr-row ${office.is_active ? '' : 'bg-table-hover'}`}>
                    <td className="td td-primary">{office.office_name}</td>
                    <td className="td whitespace-nowrap td-medium tabular-nums" data-testid="office-code">{office.office_code}</td>
                    <td className="td">
                      <StatusBadge variant={office.is_active ? 'active' : 'inactive'}>{office.is_active ? 'Active' : 'Inactive'}</StatusBadge>
                    </td>
                    <td className="td">
                      <div className="flex justify-end">
                        <RowActionMenu
                          label={`Actions for ${office.office_name}`}
                          items={[
                            { label: 'Edit', disabled: !prefix, onSelect: () => openForm(office) },
                            { label: 'Ticket QR', disabled: !office.is_active, onSelect: () => setQrOffice(office) },
                            office.is_active
                              ? { label: 'Deactivate', danger: true, onSelect: () => setConfirm(office) }
                              : { label: 'Reactivate', disabled: saving, onSelect: () => notify.confirm({ ...CONFIRM.reactivateOffice(office.office_name), onConfirm: () => setActive(office, true) }) },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                ))
              )}
        </Table>
      </TableShell>

      <Modal
        open={form !== null}
        title={form?.id ? 'Edit Office' : 'Add Office'}
        dirty={formDirty}
        onClose={saving ? undefined : formGuard.requestClose}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={formGuard.requestClose} disabled={saving}>
              Cancel
            </button>
            <SubmitButton form="office-form" busy={saving} label="Save" busyLabel={form?.id ? 'Updating…' : 'Creating…'} />
          </>
        }
      >
        {form ? (
          <form id="office-form" onSubmit={save} className="space-y-4">
            <RequiredLegend />
            <OfficeCodeField
              prefix={prefix}
              currentCode={form.currentCode}
              value={form.office_code}
              onChange={(value) => setForm({ ...form, office_code: value })}
              error={fieldErrors.office_code}
              autoFocus
            />
            <div>
              <label className="label" htmlFor="office_name">
                Office name (as printed in the Charter)<RequiredMark /></label>
              <input id="office_name" className="input" value={form.office_name} onChange={(e) => setForm({ ...form, office_name: e.target.value })} required maxLength={200} aria-invalid={fieldErrors.office_name ? true : undefined} />
              {fieldErrors.office_name ? <p className="mt-1 text-xs text-red-700">{fieldErrors.office_name}</p> : null}
            </div>
          </form>
        ) : null}
      </Modal>

      <DiscardChangesDialog open={formGuard.askDiscard} onConfirm={formGuard.confirmDiscard} onCancel={formGuard.cancelDiscard} />

      <ConfirmDialog
        open={confirm !== null}
        title="Deactivate office?"
        message={
          confirm
            ? `${confirm.office_name} will no longer be offered when adding accounts or services. Existing records that use it keep showing it. You can reactivate it later.`
            : ''
        }
        confirmLabel="Deactivate"
        danger
        busy={saving}
        onConfirm={() => setActive(confirm, false)}
        onCancel={() => setConfirm(null)}
      />

      <Modal
        open={qrOffice !== null}
        title={qrOffice ? `Ticket QR - ${qrOffice.office_name}` : 'Ticket QR'}
        showClose
        onClose={() => setQrOffice(null)}
        footer={
          qrOffice ? (
            <>
              <Button variant="secondary" onClick={() => setQrOffice(null)}>
                Close
              </Button>
              <Button
                onClick={() => window.print()}
                data-testid="office-qr-print"
                leadingIcon={
                  <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 7V3h10v4" />
                    <path d="M5 14H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-1" />
                    <rect x="5" y="12" width="10" height="5" rx="0.5" />
                  </svg>
                }
              >
                Print
              </Button>
            </>
          ) : null
        }
      >
        {qrOffice ? (
          <div className="flex flex-col items-center gap-3 py-2 text-center">
            <p className="text-sm text-slate-600">
              Scan this at the counter to open the ticket-taking page with this office&rsquo;s services ready to search.
            </p>
            <OfficeQr officeCode={qrOffice.office_code} size={192} />
            <p className="break-all text-xs tabular-nums text-slate-500">/queue/take?office={qrOffice.office_code}</p>
          </div>
        ) : null}
      </Modal>
    </div>
    {qrOffice ? (
      <>
        {/* Resets the shared landscape @page (globals.css) back to the browser default, and hides the shared
            letterhead outright: this ticket sheet is counter signage, not an official document, and keeps its
            own plain full-bleed layout. (The letterhead's own :has() rule in globals.css would otherwise show it
            too, since this sheet's root also carries .ack-print-area.) */}
        <style>{'@page { size: auto; margin: 0; } .print-header, .print-footer { display: none !important; }'}</style>
        <div
          className="ack-print-area hidden print:flex print:flex-col print:items-center print:justify-center print:p-12 print:text-center"
          data-testid="office-qr-print-sheet"
        >
          <BrandMark size={72} />
          <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-slate-500">{BRAND.campus}</p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">{qrOffice.office_name}</h1>
          <p className="mt-1 text-sm text-slate-700 font-semibold tabular-nums">{qrOffice.office_code}</p>
          <p className="mt-4 max-w-md text-sm text-slate-700">
            Scan this at the counter to open the ticket-taking page with this office&rsquo;s services ready to search.
          </p>
          <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4">
            <OfficeQr officeCode={qrOffice.office_code} size={256} testId="office-qr-print-image" />
          </div>
        </div>
      </>
    ) : null}
    </>
  );
}

export default function OfficesPage() {
  return (
    <AppShell title="Offices" subtitle="The office list as printed in the Citizen's Charter." allowedRoles={[ROLES.SUPER_ADMIN]}>
      <OfficesManager />
    </AppShell>
  );
}
