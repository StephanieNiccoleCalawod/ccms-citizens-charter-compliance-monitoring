// Sprint 6 TT1 seeded history v3: deterministic planning, the assignment by position, the write path's guarantees and
// complete removal.
// Authored for Codex; not run by the author. The planner runs against an in-memory engine with the fixture W calendar,
// never against a hosted Core.






import { DEFAULTS, OFFICE_SHARES } from '../src/modules/seed/config.js';

import { uuidFromName } from '../src/modules/seed/random.js';


import { engine } from './fake-core.js';

const OPTIONS = { ...DEFAULTS, asOf: '2026-11-12' };
const W = { 2: [480, 1140], 3: [480, 1140], 4: [480, 1140], 5: [480, 1140], 6: [480, 1020] };

function fixtureCore() {
  const e = engine(W);
  return {
    workingMinutes: async ({ start, end }) => e.workingMinutes(new Date(start).getTime(), new Date(end).getTime()),
    deadline: async ({ start, workingDays, heldMinutes = 0 }) => e.deadline(new Date(start).getTime(), workingDays, heldMinutes),
    addWorkingMinutes: async ({ datetime, minutes }) => e.advance(new Date(datetime).getTime(), minutes),
  };
}

// The real service families of the catalogue seed files (codes without "PUP-<office>-"), including two dental services.
const SERVICES = {
  REG: ['GRD-001', 'CRD-001', 'CRD-002', 'CRD-003', 'CRD-004', 'CRD-005', 'CRD-006'],
  OSAS: ['ACT-001', 'CNS-001', 'CNS-002', 'CRD-007', 'IDC-001', 'IDC-002', 'REC-001', 'REC-002'],
  ADMREG: ['ADM-001', 'ADM-002', 'ADM-003', 'ACC-001', 'ACC-002', 'ACC-003', 'GRD-001', 'GRD-002', 'CRD-001', 'VER-001'],
  ACAD: ['ENR-001', 'ENR-002', 'ENR-003', 'ENR-004', 'ENR-005', 'GRD-001', 'GRD-002', 'SHF-001', 'PET-001', 'PET-002'],
  ADMIN: ['FAC-001', 'FAC-002', 'CIR-001', 'MED-001', 'MED-002', 'MED-003', 'MED-004', 'CLR-001', 'CLR-002', 'CLR-003', 'DEN-001', 'DEN-002'],
  ACCT: ['CLR-001', 'FIN-001', 'FIN-002'],
  LIB: ['CIR-001', 'REF-001'],
  OSFA: ['DAT-001'],
};
// The registered office accounts of 11/12/2026 (8 heads, 8 staff), by office: [name, role, position].
const ACCOUNTS = {
  ACAD: [['Mark Aribon', 'office_head', 'Head, Academic Office'], ['Ednalyn Bataller', 'office_staff', 'Academic Aide']],
  ADMIN: [['John Robert Isip', 'office_head', 'Head, Campus Administrative Office'], ['Ma.Eugenia Halili', 'office_staff', 'Campus Nurse']],
  OSFA: [['Geronimo Cuadra', 'office_head', 'Head, Scholarship and Financial Assistance']],
  LIB: [['Klaribel Domingo', 'office_head', 'Librarian'], ['Jean-Paul De Guzman', 'office_staff', 'Librarian Staff'], ['Jann Liongson', 'office_staff', 'Librarian Staff']],
  ACCT: [['Rosalinda Madelo', 'office_head', 'Collecting and Disbursing Officer'], ['Hernando Liberato', 'office_staff', 'Collecting Officer']],
  REG: [['Cherryln Esparagoza', 'office_head', 'Campus Registrar'], ['Meryl Gonzalbo', 'office_staff', 'In-Charge, Student Records']],
  ADMREG: [['Cherryln Esparagoza', 'office_head', 'Campus Registrar'], ['Berna Bulawit', 'office_staff', 'In-charge, Admission']],
  OSAS: [['Alma C. Fernandez', 'office_head', 'Head, Office of Student Affairs and Services'], ['Melanie Bactasa', 'office_staff', 'Guidance Counselor, In-charge, Career and Placement Office']],
};

function fixtureInputs({ headsOnly = false, drop = null, without = null, eligibility = {} } = {}) {
  const offices = [];
  const services = [];
  const standards = [];
  const accounts = new Map();
  for (const [key] of OFFICE_SHARES) {
    const office = { office_id: uuidFromName(`office|${key}`), office_code: `PUP-${key}`, office_name: `${key} Office`, is_active: true };
    offices.push(office);
    SERVICES[key].forEach((suffix, index) => {
      const code = `PUP-${key}-${suffix}`;
      if (code === drop) return;
      const service = {
        service_id: uuidFromName(`service|${code}`), office_id: office.office_id, service_code: code, service_name: `Service ${code}`,
        classification: index % 3 === 0 ? 'COMPLEX' : 'SIMPLE', is_active: true,
        allowed_client_types: eligibility[code] ?? ['STUDENT', 'ALUMNI', 'EMPLOYEE', 'EXTERNAL'],
      };
      services.push(service);
      standards.push({
        standard_id: uuidFromName(`standard|${code}`), service_id: service.service_id, effective_from: '2025-01-01', effective_to: null,
        duration_days: index % 3 === 0 ? 3 : 0, duration_hours: index % 3 === 0 ? 0 : 2, duration_minutes: index % 3 === 0 ? 0 : 30,
      });
    });
    accounts.set(office.office_id, ACCOUNTS[key]
      .filter(([name, role]) => name !== without && (!headsOnly || role === 'office_head'))
      .map(([name, role, position]) => ({ id: uuidFromName(`account|${key}|${name}`), role, name, position }))
      .sort((a, b) => a.id.localeCompare(b.id)));
  }
  const registry = [];
  for (let i = 0; i < 400; i += 1) registry.push({ student_number: `2024-${String(i).padStart(5, '0')}-QC-0`, status: 'ENROLLED', valid_until: i < 30 ? '2026-06-30' : '2027-06-30' });
  for (let i = 0; i < 150; i += 1) registry.push({ student_number: `2018-${String(i).padStart(5, '0')}-QC-0`, status: 'ALUMNI', valid_until: null });
  registry.sort((a, b) => a.student_number.localeCompare(b.student_number));
  const calendar = new Map();
  for (const office of offices) {
    const days = new Map();
    for (let t = Date.parse('2026-01-01T00:00:00Z'); t < Date.parse('2026-11-12T00:00:00Z'); t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      const window = W[new Date(`${date}T12:00:00Z`).getUTCDay()];
      if (window) days.set(date, [{ open: window[0], close: window[1] }]);
    }
    calendar.set(office.office_id, days);
  }
  return { catalogue: { offices, services, standards }, accounts, registry, calendar, busyStaff: new Set() };
}


export { fixtureInputs, fixtureCore, OPTIONS };
