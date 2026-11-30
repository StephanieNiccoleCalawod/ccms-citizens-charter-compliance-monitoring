import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ROLE_LIST, ROLES } from 'ccms-shared/roles';
import { ROLE_BADGE_CLASSES, ROLE_BADGE_ICONS, roleBadgeClasses, roleBadgeIcon } from '../../src/lib/ui/role-style.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('role badge colours', () => {
  it('every role has a distinct maroon/neutral fill-weight style, and no two roles share one', () => {
    for (const role of ROLE_LIST) assert.ok(ROLE_BADGE_CLASSES[role], role);
    const colours = ROLE_LIST.map((role) => roleBadgeClasses(role));
    assert.equal(new Set(colours).size, ROLE_LIST.length);
  });
  it('uses the PUP maroon fill-weight hierarchy and neutral fallback without green/amber/red status hues', () => {
    assert.equal(roleBadgeClasses(ROLES.SUPER_ADMIN), 'border border-maroon-900 bg-maroon-900 font-bold text-white');
    assert.equal(roleBadgeClasses(ROLES.EXECUTIVE), 'border border-pup-maroon bg-maroon-100 text-maroon-900');
    assert.equal(roleBadgeClasses(ROLES.OFFICE_HEAD), 'border border-pup-maroon bg-surface text-pup-maroon');
    assert.equal(roleBadgeClasses(ROLES.OFFICE_STAFF), 'border border-line bg-surface-muted text-ink');
  });
  it('assigns shield/eye icons to executive & super-admin tiers and never uses green/amber/blue/purple status hues or opacity', () => {
    for (const role of ROLE_LIST) assert.doesNotMatch(roleBadgeClasses(role), /emerald|amber|red-|blue-|purple|opacity/);
    assert.doesNotMatch(read('src/components/ui/RoleBadge.js'), /opacity/);
    assert.deepEqual(ROLE_BADGE_ICONS, { super_admin: 'shield', executive: 'eye' });
    assert.equal(roleBadgeIcon(ROLES.SUPER_ADMIN), 'shield');
    assert.equal(roleBadgeIcon(ROLES.EXECUTIVE), 'eye');
    assert.equal(roleBadgeIcon(ROLES.OFFICE_HEAD), null);
    assert.equal(roleBadgeIcon(ROLES.OFFICE_STAFF), null);
  });
  it('the same role always gives the same style, and an unknown role gets a neutral grey', () => {
    assert.equal(roleBadgeClasses(ROLES.OFFICE_HEAD), roleBadgeClasses(ROLES.OFFICE_HEAD));
    assert.equal(roleBadgeClasses('something_else'), 'border border-slate-200 bg-slate-100 text-slate-700');
  });
});

describe('where the role badge is used', () => {
  it('the Accounts table and the audit log use the one RoleBadge component, and .badge-role is removed from globals.css', () => {
    assert.ok(read('src/app/accounts/page.js').includes('<RoleBadge role={account.role} />'));
    assert.ok(read('src/app/logs/page.js').includes('<RoleBadge role={event.actor_role} />'));
    assert.ok(!read('src/app/accounts/page.js').includes('variant="role"'));
    assert.doesNotMatch(read('src/app/globals.css'), /@utility badge-role/);
  });
  it('Active and Inactive record states use standardized green Active and neutral gray Inactive styles in StatusBadge', () => {
    const status = read('src/components/ui/StatusBadge.js');
    const tokens = read('src/lib/ui/badge-tokens.js');
    assert.ok(status.includes('badge-tokens.js'));
    assert.ok(tokens.includes('active: BADGE_TONES.success'));
    assert.ok(tokens.includes('inactive: BADGE_TONES.neutral'));
    assert.ok(read('src/app/accounts/page.js').includes("<StatusBadge variant={account.is_active ? 'active' : 'inactive'}>"));
  });
  it('the role values and labels are not changed here (they come from ccms-shared)', () => {
    assert.ok(!read('src/lib/ui/role-style.js').includes('ROLE_LABELS ='));
  });
});

describe('the Accounts filter row (source checks, not a browser)', () => {
  const page = read('src/app/accounts/page.js');
  const filterBar = read('src/components/forms/FilterBar.js');
  it('uses the shared FilterBar with even padding and gaps, wraps on tablet and stacks on mobile', () => {
    assert.ok(page.includes('<FilterBar'));
    assert.ok(filterBar.includes('card p-5 sm:p-6'));
    assert.ok(filterBar.includes('flex flex-wrap'));
    // every filter group is full width on a phone and a fixed width from the sm breakpoint up
    for (const id of ['account-search', 'filter-role', 'filter-office', 'filter-status']) {
      const at = page.indexOf(`htmlFor="${id}"`);
      const group = page.slice(page.lastIndexOf('<div className=', at), at);
      assert.ok(/w-full sm:w-\d+/.test(group), id);
    }
  });
  it('the filter dropdowns share one arrow style, and search and Add Account keep their places', () => {
    assert.equal([...page.matchAll(/id="filter-(role|office|status)" className="input select-chevron"/g)].length, 3);
    assert.ok(filterBar.includes('sm:ml-auto sm:w-auto'));
    assert.ok(page.includes('id="account-search"') && page.includes('+ Add Account'));
  });
});

describe('the Offices status filter (source checks, not a browser)', () => {
  const page = read('src/app/offices/page.js');
  const filterBar = read('src/components/forms/FilterBar.js');
  it('has a Status dropdown (All, Active, Inactive) beside the search, using the shared FilterBar', () => {
    assert.ok(page.includes('htmlFor="office-status"'));
    assert.ok(page.includes('id="office-status" className="input select-chevron"'));
    for (const value of ['value=""', 'value="active"', 'value="inactive"']) assert.ok(page.includes(value), value);
    assert.ok(page.includes('<FilterBar'));
    assert.ok(filterBar.includes('card p-5 sm:p-6'));
  });
  it('filters the list already loaded, together with the search, and sends no new request', () => {
    assert.ok(page.includes("(status === '' || (status === 'active') === o.is_active)"));
    assert.ok(page.includes('}, [state.items, search, status]);'));
  });
  it('Search office and + Add Office keep their places', () => {
    assert.ok(page.includes('id="office-search"') && page.includes('+ Add Office') && filterBar.includes('sm:ml-auto'));
  });
});

describe('the Services filter row (source checks, not a browser)', () => {
  const page = read('src/app/services/page.js');
  const filterBar = read('src/components/forms/FilterBar.js');
  it('uses the shared FilterBar with the same panel padding as the other filter panels', () => {
    assert.ok(page.includes('function ServicesManager'));
    assert.ok(page.includes('<FilterBar'));
    assert.ok(filterBar.includes('card p-5 sm:p-6'));
    assert.ok(filterBar.includes('flex flex-wrap'));
  });
  it('Office, Classification and Status share the select arrow and have fixed widths from the sm size, full width on a phone', () => {
    assert.equal([...page.matchAll(/className="input select-chevron"/g)].length, 3);
    for (const id of ['svc-office', 'svc-class', 'svc-status']) {
      const at = page.indexOf(`htmlFor="${id}"`);
      const group = page.slice(page.lastIndexOf('<div className=', at), at);
      assert.ok(/w-full sm:w-\d+/.test(group), id);
    }
  });
  it('search and Add Service (which still opens the form) keep working and stay at the right', () => {
    assert.ok(page.includes('id="svc-search"') && page.includes('applyFilters(filters)'));
    assert.ok(page.includes('onClick={() => openForm(null)}>') && page.includes('+ Add Service'));
    assert.ok(filterBar.includes('sm:ml-auto'));
  });
});

describe('no Apply or Search button on the admin filter panels (source checks, not a browser)', () => {
  it('Services: the dropdowns apply when changed and the search on Enter or when the field is left, with no Search button', () => {
    const page = read('src/app/services/page.js');
    assert.ok(page.includes('onBlur={() => filters.search.trim() !== applied.search.trim() && applyFilters(filters)}'));
    assert.ok(!/>\s*Search\s*<\/button>/.test(page));
    assert.ok(page.includes('applyFilters({ ...filters, office_id: e.target.value })'));
  });
  it('Logs: no Apply button, uses the shared FilterBar', () => {
    const page = read('src/app/logs/page.js');
    assert.ok(!page.includes('Apply filters'));
    assert.ok(page.includes('<FilterBar') && page.includes('onSubmit={apply}'));
  });
  it('Transactions, Accounts and Offices have none either', () => {
    for (const file of ['src/app/transactions/page.js', 'src/app/accounts/page.js', 'src/app/offices/page.js']) assert.ok(!read(file).includes('Apply filters'), file);
  });
});
