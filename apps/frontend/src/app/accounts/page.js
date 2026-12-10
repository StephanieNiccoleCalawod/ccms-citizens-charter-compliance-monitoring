'use client';

import { fetchEveryPage, pageSlice, sortNewestFirst } from '../../lib/ui/newest-first.js';
import RecordOption from '../../components/forms/RecordOption.js';
import { isSelectable } from '../../lib/ui/record-status.js';
import PasswordField from '../../components/forms/PasswordField.js';
import { passwordStatus } from '../../lib/ui/password-guidance.js';
import SubmitButton from '../../components/ui/SubmitButton.js';
import { notify } from '../../lib/ui/notify.js';
import { CONFIRM } from '../../lib/ui/tier1-confirm.js';
import { saveFailureMessage } from '../../lib/ui/save-feedback.js';
import SearchInput from '../../components/forms/SearchInput.js';
import FilterBar from '../../components/forms/FilterBar.js';
import Button from '../../components/ui/Button.js';
import { RequiredMark } from '../../components/forms/Field.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ROLES, ROLE_LABELS, ROLE_LIST, isOfficeBound } from 'ccms-shared/roles';
import AppShell from '../../components/layout/AppShell.js';
import ClerkAccessPanel from '../../components/account/ClerkAccessPanel.js';
import ConfirmDialog from '../../components/dialogs/ConfirmDialog.js';
import DiscardChangesDialog from '../../components/dialogs/DiscardChangesDialog.js';
import ErrorBanner from '../../components/feedback/ErrorBanner.js';
import Modal from '../../components/modals/Modal.js';
import RowActionMenu from '../../components/ui/RowActionMenu.js';
import AccountAccessModal from '../../components/access/AccountAccessModal.js';
import { listAccessGrants } from '../../lib/api/access.js';
import StatusBadge from '../../components/ui/StatusBadge.js';
import RoleBadge from '../../components/ui/RoleBadge.js';
import TableState from '../../components/ui/TableState.js';
import Tabs, { tabPanelProps } from '../../components/ui/Tabs.js';
import Pager from '../../components/navigation/Pager.js';
import TableShell, { Table, Th } from '../../components/ui/TableShell.js';
import { ACCOUNTS_API } from '../../lib/api/identity.js';
import { OFFICES_API } from '../../lib/api/catalogue.js';
import { apiFetch } from '../../lib/auth/session.js';
import { authProvider, clerkEnabled } from '../../lib/auth/provider.js';
import { ADD_ACCOUNT_CLERK_CODES, accountPasswordMode, accountPasswordRule, keyRolePasswordError, addAccountClerkStatus, clerkToolsNote, invitationOutcome, prefillFullName } from '../../lib/ui/clerk-access.js';
import { createAccountWithClerkInvitation, findClerkLoginByEmail, listClerkLinks, sendClerkInvitationForAccount } from '../../lib/api/clerk-access.js';
import { showActionFailure, showActionSuccess, showInvalidForm } from '../../lib/ui/action-result.js';
import { formatDateTime } from '../../lib/ui/date-format.js';
import { useFormDirty } from '../../lib/ui/useFormDirty.js';
import { useDiscardGuard } from '../../lib/ui/useDiscardGuard.js';
import { POSITION_MAX, accountBody, accountToForm, accountsParams, positionCounter, positionError, positionLabel } from '../../lib/ui/account-position.js';
import { accountEmailError, accountServerFieldErrors, firstInvalidAccountField, nextEmailErrorsOnBlur, nextEmailErrorsOnChange } from '../../lib/ui/account-email.js';
import { FieldError } from '../../components/forms/Field.js';

const ACCOUNTS_TABS = [{ id: 'accounts', label: 'Accounts' }, { id: 'clerk', label: 'Clerk Sign-in Access' }];

const DEFAULT_PAGE_SIZE = 10;
const EMPTY_FORM = { employee_no: '', full_name: '', email: '', role: ROLES.OFFICE_STAFF, office_id: '', position: '', password: '' };
const NO_FILTERS = { q: '', role: '', office_id: '', status: 'active' };

function AccountsManager() {
  // Clerk sign-in: while it is on, the initial password is optional (empty = the person signs in with their PUP account and
  // Identity stores no password). Legacy: required, as before. The create payload itself is unchanged.
  const clerkMode = accountPasswordMode({ provider: authProvider(), clerkOn: clerkEnabled() });
  // Add Account, Clerk actions: "Find in Clerk" (directory on) and "Send invitation" (invitations on); Identity says which are
  // switched on (GET /clerk-access/links). Both are Super Admin only on the server, like creating an account.
  const [clerkTools, setClerkTools] = useState({ loaded: false, failed: false, directory: false, invitations: false });
  const [clerkCheck, setClerkCheck] = useState(null); // { loading, email, status?, error?, notice? } for the email in the form
  const [inviting, setInviting] = useState(false);
  useEffect(() => {
    if (!clerkEnabled()) return;
    listClerkLinks()
      .then((links) => setClerkTools({ loaded: true, failed: false, directory: links?.directory === true, invitations: links?.invitations === true }))
      .catch(() => setClerkTools({ loaded: true, failed: true, directory: false, invitations: false })); // the buttons stay disabled; Save works as before
  }, []);
  const [filters, setFilters] = useState({ ...NO_FILTERS });
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [list, setList] = useState({ loading: true, items: [], total: 0, error: null });
  const [offices, setOffices] = useState([]);
  const [form, setForm] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null); // { type: 'deactivate' | 'reset', account }
  const [grants, setGrants] = useState([]); // S8-52: the extra access of every account, to show "Extra access" and Remove on the row
  const [accessFor, setAccessFor] = useState(null);
  const loadGrants = useCallback(() => listAccessGrants().then((data) => setGrants(data.items ?? [])).catch(() => {}), []);
  useEffect(() => { loadGrants(); }, [loadGrants]);
  const grantsOf = (account) => grants.filter((g) => g.account_id === account.account_id);
  const formDirty = useFormDirty(form);
  const formGuard = useDiscardGuard(formDirty, () => setForm(null));

  // Fallback focus. The control that started an action (a row's "⋮" button, or Add Account) is
  // remembered in pendingTrigger. Once the action has finished and its dialogs are closed, and ONLY
  // if that control is gone from the page (e.g. its row was filtered out by the reload) and focus has
  // fallen to <body>, focus goes to Add Account. Nothing runs when no action is pending, and focus the
  // user has moved elsewhere is never taken.
  const pendingTrigger = useRef(null);
  const addButtonRef = useRef(null);
  const emailInteractedRef = useRef(false);
  function rememberTrigger() {
    const active = document.activeElement;
    pendingTrigger.current = active && active !== document.body ? active : null;
  }
  // list is a dependency so this re-checks once a reload has been applied to the page.
  useEffect(() => {
    const trigger = pendingTrigger.current;
    if (!trigger || busy || form !== null || confirm !== null) return;
    pendingTrigger.current = null;
    if (trigger.isConnected) return; // still there: the dialog (or menu) already returned focus to it
    const active = document.activeElement;
    if (!active || active === document.body) addButtonRef.current?.focus();
  }, [list, form, confirm, busy]);

  // Offices come from the Catalogue service (accounts only store the office ID).
  useEffect(() => {
    apiFetch(OFFICES_API)
      .then((data) => setOffices(data.items))
      .catch((err) => setList((current) => ({ ...current, error: `Offices could not be loaded: ${err.message}` })));
  }, []);

  // Search waits for a short pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedQuery(filters.q);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [filters.q]);

  // Depend on the individual filter values, not the whole `filters` object: that object is replaced on
  // every keystroke in the search box, which would re-run the request before the debounce above fires.
  const { role, office_id, status } = filters;
  // Number of the newest request. A response that is no longer the newest (an older search, or a
  // reload after save/deactivate/reactivate/reset that a later request has overtaken) is ignored.
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    setList((current) => ({ ...current, loading: true, error: null }));
    try {
      // The service returns accounts A to Z in pages, so all pages of this search are read and ordered newest first here.
      const all = await fetchEveryPage(apiFetch, (pageNo, size) => {
        return `${ACCOUNTS_API}?${accountsParams({ page: pageNo, pageSize: size, q: appliedQuery, role, office_id, status })}`;
      });
      if (request !== latestRequest.current) return;
      const items = sortNewestFirst(all);
      setList({ loading: false, items, total: items.length, error: null });
    } catch (err) {
      if (request !== latestRequest.current) return;
      setList((current) => ({ ...current, loading: false, error: err.message }));
    }
  }, [appliedQuery, role, office_id, status]);

  useEffect(() => {
    load();
  }, [load]);

  const officeById = useMemo(() => new Map(offices.map((o) => [o.office_id, o])), [offices]);
  const officeLabel = (id) => {
    if (!id) return '—';
    const office = officeById.get(id);
    return office ? `${office.office_name}${office.is_active ? '' : ' (inactive)'}` : 'Unknown office';
  };
  // Inactive offices cannot be assigned, except the one an account already has (so the edit form can show it).

  // A new page size starts again at page 1; the filters and search stay as they are.
  function changePageSize(size) {
    setPageSize(size);
    setPage(1);
  }

  function setFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
    if (key !== 'q') setPage(1);
  }

  function openForm(account) {
    rememberTrigger();
    emailInteractedRef.current = false;
    setFieldErrors({});
    setClerkCheck(null);
    setForm(
      account ? accountToForm(account) : { ...EMPTY_FORM },
    );
  }

  function changeRole(role) {
    setForm((current) => ({ ...current, role, office_id: isOfficeBound(role) ? current.office_id : '' }));
  }

  function focusFirstInvalid(errors) {
    const first = firstInvalidAccountField(errors);
    if (first) document.getElementById(first)?.focus();
  }

  // A password typed while the role needed one is not sent after switching to a role whose field is hidden (what is not shown is not sent).
  const sentPassword = (f) => (accountPasswordRule(clerkMode, f.role).show ? f.password : '');

  /** The field checks Save makes before any request (also used by Send invitation). Returns the problems, or null. */
  function formProblems(title) {
    emailInteractedRef.current = true;
    const emailProblem = accountEmailError(form.email);
    const tooLong = positionError(form.position);
    // Only what Identity itself would refuse stops the request here (see lib/ui/password-guidance.js).
    // While Clerk sign-in is on, an empty password is allowed: the person signs in with their PUP account (Identity agrees).
    // DEF-16 A3: a Super Admin or Office Head needs one even then. Executive and Office Staff keep the optional (hidden) password.
    const keyRoleMissing = !form.id ? keyRolePasswordError(clerkMode, form.role, form.password) : '';
    const password = keyRoleMissing ? { blocking: true, message: keyRoleMissing }
      : !form.id && !(clerkMode.passwordOptional && !form.password)
        ? passwordStatus(form.password)
        : { blocking: false, message: '' };
    const clientErrors = {
      ...(emailProblem ? { email: emailProblem } : {}),
      ...(tooLong ? { position: tooLong } : {}),
      ...(password.blocking ? { password: password.message } : {}),
    };
    if (Object.keys(clientErrors).length === 0) return null;
    setFieldErrors(clientErrors);
    focusFirstInvalid(clientErrors);
    showInvalidForm({ title, focus: firstInvalidAccountField(clientErrors) });
    return clientErrors;
  }

  /**
   * A failed save or invitation: the modal stays open with what was typed; field problems show under their fields, and one
   * result dialog says why. An uncertain creation must be checked manually.
   */
  function showFailure(err, { title, retry, repeatable = false }) {
    const serverErrors = accountServerFieldErrors(err);
    setFieldErrors(serverErrors);
    focusFirstInvalid(serverErrors);
    const fieldErr = Object.keys(serverErrors).length && err?.status === 409 ? { ...err, message: err?.message, details: serverErrors } : err;
    showActionFailure({ title, err: fieldErr, message: err?.message, focus: firstInvalidAccountField(serverErrors) ?? 'email', retry, repeatable });
  }

  const resubmit = () => document.getElementById('account-form')?.requestSubmit();

  async function save(event) {
    event.preventDefault();
    if (busy) return; // one request at a time
    const title = form.id ? 'Unable to update account' : 'Unable to save account';
    if (formProblems(title)) return;
    setBusy(true);
    setFieldErrors({});
    try {
      const body = accountBody(form, { officeBound: isOfficeBound(form.role) });
      if (form.id) await apiFetch(`${ACCOUNTS_API}/${form.id}`, { method: 'PUT', body });
      else await apiFetch(ACCOUNTS_API, { method: 'POST', body: { ...body, password: sentPassword(form) } });
      setForm(null);
      // Only after the server confirmed it; one result dialog, no toast.
      showActionSuccess(form.id
        ? { title: 'Account updated', message: `${form.full_name.trim() || 'The account'} was updated.` }
        : { title: 'Account created', message: `The account for ${form.email.trim()} was saved.` });
      await load();
    } catch (err) {
      // An uncertain new account must be checked manually before submitting again.
      showFailure(err, { title, retry: resubmit });
    } finally {
      setBusy(false);
    }
  }

  // "Find in Clerk": checks the email, then asks Identity which Clerk account uses it. Read only: the account is not saved.
  async function findInClerk() {
    if (busy || clerkCheck?.loading) return;
    emailInteractedRef.current = true;
    const problem = accountEmailError(form.email);
    if (problem) {
      setFieldErrors((current) => ({ ...current, email: problem }));
      document.getElementById('email')?.focus();
      return;
    }
    const email = form.email;
    setClerkCheck({ loading: true, email });
    try {
      const status = await findClerkLoginByEmail(email);
      setClerkCheck({ loading: false, email, status });
      // A found name fills Full name only while it is still empty.
      setForm((current) => (current ? { ...current, full_name: prefillFullName(current.full_name, status) } : current));
    } catch (err) {
      const message = saveFailureMessage(err, 'Clerk could not be checked right now. Please try again.');
      setClerkCheck({ loading: false, email, error: message });
      notify.error(message);
    }
  }

  // "Send invitation": the same checks as Save, then Identity saves the account and sends its Clerk invitation. When the
  // email already has a Clerk account or a waiting invitation, nothing is saved and the status shows under the email.
  async function sendInvitation() {
    if (busy) return; // one request at a time: a second click cannot send a second invitation
    if (formProblems('Unable to send invitation')) return;
    const email = form.email;
    setBusy(true);
    setInviting(true);
    setFieldErrors({});
    try {
      const body = accountBody(form, { officeBound: isOfficeBound(form.role) });
      const result = await createAccountWithClerkInvitation({ ...body, password: sentPassword(form) });
      setForm(null);
      invitationResult(result);
      await load();
    } catch (err) {
      if (ADD_ACCOUNT_CLERK_CODES.includes(err?.code)) {
        // Nothing was saved: the status shows under the email, and the dialog says why. Sending again would be refused the same way.
        setClerkCheck({ loading: false, email, status: err.details?.status ?? null, notice: err.message });
        showActionFailure({ title: 'Unable to send invitation', err, message: err.message, focus: 'email' });
      } else {
        showFailure(err, { title: 'Unable to send invitation', retry: () => sendInvitation() });
      }
    } finally {
      setInviting(false);
      setBusy(false);
    }
  }

  // The account is saved; the invitation was sent, or Clerk did not take it (then Try again sends it for that account: the
  // server refuses a second open invitation, so it is safe).
  function invitationResult(result) {
    const outcome = invitationOutcome(result);
    if (outcome.ok) {
      showActionSuccess({ title: 'Invitation sent', message: outcome.message });
      return;
    }
    const accountId = result?.account?.account_id;
    notify.failed({
      title: 'Invitation not sent',
      message: outcome.message,
      onRetry: accountId ? async () => {
        try {
          const sent = await sendClerkInvitationForAccount(accountId);
          invitationResult({ account: result.account, invitation: { sent: true, invited_at: sent?.invited_at } });
        } catch (err) {
          invitationResult({ account: result.account, invitation: { sent: false, message: err?.message } });
        }
      } : null,
    });
  }

  // Add Account only (not Edit), while Clerk sign-in is on.
  const showClerkActions = Boolean(form && !form.id && clerkEnabled());

  async function runConfirmed() {
    const { type, account } = confirm;
    setBusy(true);
    try {
      if (type === 'deactivate') {
        await apiFetch(`${ACCOUNTS_API}/${account.account_id}/deactivate`, { method: 'PATCH' });
        notify.success(`${account.full_name} was deactivated and signed out.`);
      } else {
        const result = await apiFetch(`${ACCOUNTS_API}/${account.account_id}/reset-password`, { method: 'POST' });
        notify.success(result?.message || 'Password reset link sent.');
      }
      setConfirm(null);
      await load();
    } catch (err) {
      setConfirm(null);
      notify.error(saveFailureMessage(err, err.message));
    } finally {
      setBusy(false);
    }
  }

  function askConfirm(type, account) {
    rememberTrigger();
    setConfirm({ type, account });
  }

  async function reactivate(account) {
    rememberTrigger();
    setBusy(true);
    try {
      await apiFetch(`${ACCOUNTS_API}/${account.account_id}/reactivate`, { method: 'PATCH' });
      notify.success(`${account.full_name} was reactivated.`);
      await load();
    } catch (err) {
      notify.error(saveFailureMessage(err, err.message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <ErrorBanner message={list.error} onDismiss={() => setList((current) => ({ ...current, error: null }))} />

      <FilterBar
        label="Account filters"
        dirty={Boolean(filters.q.trim() || filters.role || filters.office_id || filters.status !== 'active')}
        onClear={() => {
          setFilters({ ...NO_FILTERS });
          setAppliedQuery('');
          setPage(1);
        }}
        actions={
          <Button ref={addButtonRef} className="w-full sm:w-auto" onClick={() => openForm(null)}>
            + Add Account
          </Button>
        }
      >
        <div className="w-full sm:w-56">
          <label className="label" htmlFor="account-search">Search</label>
          <SearchInput id="account-search" value={filters.q} onChange={(e) => setFilter('q', e.target.value)} />
        </div>
        <div className="w-full sm:w-40">
          <label className="label" htmlFor="filter-role">Role</label>
          <select id="filter-role" className="input select-chevron" value={filters.role} onChange={(e) => setFilter('role', e.target.value)}>
            <option value="">All roles</option>
            {ROLE_LIST.map((role) => (
              <option key={role} value={role}>{ROLE_LABELS[role]}</option>
            ))}
          </select>
        </div>
        <div className="w-full sm:w-48">
          <label className="label" htmlFor="filter-office">Office</label>
          <select id="filter-office" className="input select-chevron" value={filters.office_id} onChange={(e) => setFilter('office_id', e.target.value)}>
            <option value="">All offices</option>
            {offices.filter((o) => isSelectable(o) || filters.status !== 'active' || o.office_id === filters.office_id).map((o) => (
              <RecordOption key={o.office_id} record={o} value={o.office_id}>{o.office_name}</RecordOption>
            ))}
          </select>
        </div>
        <div className="w-full sm:w-32">
          <label className="label" htmlFor="filter-status">Status</label>
          <select id="filter-status" className="input select-chevron" value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">All</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
      </FilterBar>

      <TableShell footer={<Pager page={page} pageSize={pageSize} total={list.total} onPage={setPage} onPageSizeChange={changePageSize} loading={list.loading} />}>
        <Table
          busy={list.loading}
          minWidth="60rem"
          head={
            <tr>
              <Th>Name</Th>
              <Th>Position</Th>
              <Th>Email</Th>
              <Th>Role</Th>
              <Th>Office</Th>
              <Th>Status</Th>
              <Th align="right" className="whitespace-nowrap">Actions</Th>
            </tr>
          }
        >
              {list.loading ? (
                <TableState colSpan={7} kind="loading">Loading accounts…</TableState>
              ) : list.error && list.items.length === 0 ? (
                <TableState colSpan={7} kind="error">{list.error}</TableState>
              ) : list.items.length === 0 ? (
                filters.q.trim() || filters.role || filters.office_id || filters.status !== 'active' ? (
                  <TableState
                    colSpan={7}
                    variant="search"
                    title="No Matching Accounts Found"
                    actionLabel="Clear Filters"
                    onAction={() => {
                      setFilters({ ...NO_FILTERS });
                      setAppliedQuery('');
                      setPage(1);
                    }}
                  >
                    No accounts match your current search or filter selections.
                  </TableState>
                ) : (
                  <TableState
                    colSpan={7}
                    icon="users"
                    title="No Accounts Yet"
                    actionLabel="+ Add Account"
                    onAction={() => openForm(null)}
                    actionVariant="primary"
                  >
                    No user accounts have been created yet.
                  </TableState>
                )
              ) : (
                pageSlice(list.items, page, pageSize).rows.map((account) => (
                  <tr key={account.account_id} className={`tr-row ${account.is_active ? '' : 'bg-table-hover'}`}>
                    <td className="td min-w-48">
                      <p className="td-primary">{account.full_name}</p>
                      <p className="text-xs text-slate-500">{account.employee_no}</p>
                    </td>
                    <td className="td" data-testid="account-position">{positionLabel(account.position)}</td>
                    <td className="td">{account.email}</td>
                    <td className="td"><RoleBadge role={account.role} /></td>
                    <td className="td">{officeLabel(account.office_id)}</td>
                    <td className="td">
                      <StatusBadge variant={account.is_active ? 'active' : 'inactive'}>{account.is_active ? 'Active' : 'Inactive'}</StatusBadge>
                    </td>
                    <td className="td">
                      <div className="flex justify-end">
                        <RowActionMenu
                          vertical
                          label={`Actions for ${account.full_name}`}
                          items={
                            account.is_active
                              ? [
                                  { label: 'Edit', onSelect: () => openForm(account) },
                                  { label: 'Reset password', onSelect: () => askConfirm('reset', account) },
                                  ...(grantsOf(account).length ? [{ label: `Extra access (${grantsOf(account).length})`, onSelect: () => setAccessFor(account) }] : []),
                                  { label: 'Deactivate', danger: true, onSelect: () => askConfirm('deactivate', account) },
                                ]
                              : [
                                  { label: 'Edit', onSelect: () => openForm(account) },
                                  ...(grantsOf(account).length ? [{ label: `Extra access (${grantsOf(account).length})`, onSelect: () => setAccessFor(account) }] : []),
                                  { label: 'Reactivate', disabled: busy, onSelect: () => notify.confirm({ ...CONFIRM.reactivateAccount(account.full_name), onConfirm: () => reactivate(account) }) },
                                ]
                          }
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
        title={form?.id ? 'Edit Account' : 'Add Account'}
        dirty={formDirty}
        onClose={busy ? undefined : formGuard.requestClose}
        footer={
          // Cancel on the left; Find in Clerk, Send invitation and Save grouped on the right, in that order. The footer stays
          // visible while the form scrolls (Modal), and on a narrow screen the group wraps in the same order.
          <>
            {showClerkActions ? <AddAccountClerkNotes tools={clerkTools} /> : null}
            <button type="button" className="btn-secondary mr-auto" onClick={formGuard.requestClose} disabled={busy}>Cancel</button>
            <div className="flex min-w-0 max-w-full flex-wrap justify-end gap-2" data-testid="account-footer-actions">
              {showClerkActions ? (
                <AddAccountClerkButtons
                  tools={clerkTools}
                  check={clerkCheck}
                  busy={busy}
                  inviting={inviting}
                  onFind={findInClerk}
                  onInvite={sendInvitation}
                />
              ) : null}
              <SubmitButton form="account-form" busy={busy && !inviting} disabled={inviting} label="Save" busyLabel={form?.id ? 'Updating…' : 'Creating…'} />
            </div>
          </>
        }
      >
        {form ? (
          <form id="account-form" onSubmit={save} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="employee_no">Employee no. <span className="text-xs font-normal text-slate-500">(optional)</span></label>
                <input id="employee_no" className="input" value={form.employee_no} onChange={(e) => setForm({ ...form, employee_no: e.target.value })} autoFocus />
                {fieldErrors.employee_no ? <p className="mt-1 text-xs text-red-700">{fieldErrors.employee_no}</p> : null}
              </div>
              <div>
                <label className="label" htmlFor="full_name">Name<RequiredMark /></label>
                <input id="full_name" className="input" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required />
                {fieldErrors.full_name ? <p className="mt-1 text-xs text-red-700">{fieldErrors.full_name}</p> : null}
              </div>
            </div>
            <div>
              <label className="label" htmlFor="email">Email<RequiredMark /></label>
              <input
                id="email"
                type="email"
                className="input"
                value={form.email}
                onFocus={() => { emailInteractedRef.current = true; }}
                onChange={(e) => {
                  const email = e.target.value;
                  emailInteractedRef.current = true;
                  setForm((current) => (current ? { ...current, email } : current));
                  setFieldErrors((current) => nextEmailErrorsOnChange(current, email));
                  // A Clerk result belongs to the email it was found for.
                  setClerkCheck((current) => (current && !current.loading && current.email.trim().toLowerCase() !== email.trim().toLowerCase() ? null : current));
                }}
                onBlur={(e) => setFieldErrors((current) => nextEmailErrorsOnBlur(current, e.target.value, emailInteractedRef.current))}
                aria-required="true"
                aria-invalid={fieldErrors.email ? 'true' : undefined}
                aria-describedby={fieldErrors.email ? 'email-error' : undefined}
                required
              />
              <FieldError id="email-error">{fieldErrors.email}</FieldError>
              {showClerkActions ? <AddAccountClerkStatus check={clerkCheck} /> : null}
            </div>
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <label className="label" htmlFor="position">Position / Designation</label>
                <span className={`text-xs ${positionError(form.position) ? 'font-semibold text-red-700' : 'text-slate-500'}`} data-testid="position-counter" aria-live="polite">{positionCounter(form.position)}</span>
              </div>
              <input
                id="position"
                className="input"
                value={form.position}
                onChange={(e) => setForm({ ...form, position: e.target.value })}
                onBlur={(e) => setForm((current) => (current ? { ...current, position: e.target.value.trim() } : current))}
                aria-invalid={fieldErrors.position ? 'true' : undefined}
                aria-describedby="position-help position-error"
                autoComplete="off"
              />
              <p id="position-help" className="mt-1 text-xs text-slate-500">Optional. A label shown on screens, such as &ldquo;Administrative Aide III&rdquo;. Up to {POSITION_MAX} characters. It does not change what the person can do.</p>
              <FieldError id="position-error">{fieldErrors.position}</FieldError>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="role">Role<RequiredMark /></label>
                <select id="role" className="input select-chevron" value={form.role} onChange={(e) => changeRole(e.target.value)}>
                  {ROLE_LIST.map((role) => (
                    <option key={role} value={role}>{ROLE_LABELS[role]}</option>
                  ))}
                </select>
                {fieldErrors.role ? <p className="mt-1 text-xs text-red-700">{fieldErrors.role}</p> : null}
              </div>
              {isOfficeBound(form.role) ? (
                <div>
                  <label className="label" htmlFor="office_id">Office<RequiredMark /></label>
                  <select id="office_id" className="input select-chevron" value={form.office_id} onChange={(e) => setForm({ ...form, office_id: e.target.value })}>
                    <option value="">Select an office</option>
                    {offices.filter((o) => isSelectable(o) || o.office_id === form.office_id).map((o) => (
                      <RecordOption key={o.office_id} record={o} value={o.office_id}>{o.office_name}</RecordOption>
                    ))}
                  </select>
                  {fieldErrors.office_id ? <p className="mt-1 text-xs text-red-700">{fieldErrors.office_id}</p> : null}
                </div>
              ) : null}
            </div>
            {/* The initial password is asked only in the password-only (legacy) sign-in, where Identity needs one. While Clerk
                sign-in is on, the field and its guidance are not shown: the new account is created without a password and the
                person signs in with their PUP account (Clerk). The create payload is unchanged (an empty password). */}
            {/* DEF-16 A3: under Clerk sign-in, a Super Admin or Office Head still gets the field, required, so they can sign in if Clerk is down. */}
            {!form.id && accountPasswordRule(clerkMode, form.role).show ? (
              <PasswordField
                value={form.password}
                onChange={(password) => setForm({ ...form, password })}
                error={fieldErrors.password ?? null}
                required
                label="Initial password"
                helper={accountPasswordRule(clerkMode, form.role).keyRole
                  ? 'Required for a Super Admin or Office Head, so they can still sign in if Clerk is down. The person can change it through a reset link.'
                  : 'The person can change it through a reset link.'}
              />
            ) : null}
          </form>
        ) : null}
      </Modal>

      {accessFor ? <AccountAccessModal account={accessFor} grants={grantsOf(accessFor)} onClose={() => setAccessFor(null)} onChanged={loadGrants} /> : null}
      <DiscardChangesDialog open={formGuard.askDiscard} onConfirm={formGuard.confirmDiscard} onCancel={formGuard.cancelDiscard} />
      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.type === 'reset' ? 'Send password reset link?' : 'Deactivate account?'}
        message={
          confirm?.type === 'reset'
            ? `A time-limited reset link will be emailed to ${confirm?.account.email}. Their current password keeps working until they use it.`
            : `${confirm?.account.full_name} will be signed out and will not be able to sign in until you reactivate the account. Their records are kept.`
        }
        confirmLabel={confirm?.type === 'reset' ? 'Send link' : 'Deactivate'}
        danger={confirm?.type === 'deactivate'}
        busy={busy}
        onConfirm={runConfirmed}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

/**
 * Add Account footer: "Find in Clerk" and "Send invitation", before Save. Send invitation is not offered once the email is
 * known to have a Clerk account or a waiting invitation; a switched-off action is disabled (AddAccountClerkNotes says why).
 */
function AddAccountClerkButtons({ tools, check, busy, inviting, onFind, onInvite }) {
  const view = addAccountClerkStatus(check?.status);
  const blocked = view.found || Boolean(check?.status?.invitation);
  return (
    <>
      <Button variant="secondary" disabled={busy || !tools.directory} loading={check?.loading === true} loadingLabel="Finding…" onClick={onFind} data-testid="account-find-in-clerk">
        Find in Clerk
      </Button>
      <Button disabled={(busy && !inviting) || check?.loading === true || blocked || !tools.invitations} loading={inviting} loadingLabel="Sending…" onClick={onInvite} data-testid="account-send-invitation">
        Send invitation
      </Button>
    </>
  );
}

/** Above the footer buttons: why a Clerk action is off (Save still works), and what Send invitation does. Full width. */
function AddAccountClerkNotes({ tools }) {
  const off = tools.loaded ? clerkToolsNote(tools) : '';
  if (!off && !tools.invitations) return null;
  return (
    <div className="basis-full text-right text-xs" data-testid="account-clerk-notes">
      {off ? <p className="text-amber-800" data-testid="account-clerk-off">{off}</p> : null}
      {tools.invitations ? <p className="text-slate-500">Send invitation saves this account and emails the person a Clerk invitation. Their first sign-in links it to this account.</p> : null}
    </div>
  );
}

/** Under the Email field: what Find in Clerk (or a refused Send invitation) found for this email. */
function AddAccountClerkStatus({ check }) {
  const view = addAccountClerkStatus(check?.status, { formatDate: formatDateTime });
  return (
    <div role="status" aria-live="polite" data-testid="account-clerk-status">
      {check?.error ? <p className="mt-2 text-xs text-red-700">{check.error}</p> : null}
      {view.lines.length ? (
        <div className={`mt-2 rounded-lg border px-3 py-2 text-xs ${view.found ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
          {view.lines.map((line) => <p key={line}>{line}</p>)}
        </div>
      ) : null}
    </div>
  );
}

// The Clerk Sign-in Access tab only exists while Clerk sign-in is switched on; Accounts looks and behaves exactly as
// before (no tab bar at all) when it is off. A visit with ?tab=clerk while Clerk is off falls back to the Accounts tab
// rather than showing an empty or broken one. Once the Clerk tab has been opened, it stays mounted (just hidden) so
// switching back to it does not refetch or lose what was on screen.
function AccountsTabs() {
  // All hooks run on every render, in the same order, whether or not Clerk is on: clerkEnabled() comes from build-time
  // env vars, so it cannot change between renders, but the early return below (for the "Clerk is off" case) must still
  // come after every hook call.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const clerkOn = clerkEnabled();
  const tab = clerkOn && searchParams.get('tab') === 'clerk' ? 'clerk' : 'accounts';
  // True once the Clerk tab has been opened, and stays true: it then stays mounted (just hidden) so switching back
  // to it never refetches. The initial value covers arriving straight on ?tab=clerk; changeTab (an event handler,
  // called for every click or keyboard switch, per Tabs.js) covers switching to it after the page has loaded.
  const [clerkVisited, setClerkVisited] = useState(tab === 'clerk');

  function changeTab(id) {
    if (id === 'clerk') setClerkVisited(true);
    const params = new URLSearchParams(searchParams);
    if (id === 'clerk') params.set('tab', 'clerk');
    else params.delete('tab');
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  // No Clerk sign-in, no tab to switch to: the page looks and behaves exactly as it did before this tab existed.
  if (!clerkOn) return <AccountsManager />;

  return (
    <div className="space-y-4">
      <Tabs label="Accounts sections" idPrefix="accounts" tabs={ACCOUNTS_TABS} value={tab} onChange={changeTab} />
      <div {...tabPanelProps('accounts', 'accounts')} hidden={tab !== 'accounts'}>
        <AccountsManager />
      </div>
      <div {...tabPanelProps('accounts', 'clerk')} hidden={tab !== 'clerk'}>
        {clerkVisited ? <ClerkAccessPanel active={tab === 'clerk'} /> : null}
      </div>
    </div>
  );
}

export default function AccountsPage() {
  return (
    <AppShell title="Accounts" subtitle="Add CCCMS accounts and control who can sign in." allowedRoles={[ROLES.SUPER_ADMIN]}>
      <AccountsTabs />
    </AppShell>
  );
}
