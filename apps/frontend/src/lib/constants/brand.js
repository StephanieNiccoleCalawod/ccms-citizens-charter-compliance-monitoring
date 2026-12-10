export const BRAND = {
  campus: 'PUP Quezon City',
  system: 'CCCMS',
  fullName: "Citizen's Charter Monitoring and Compliance System",
};

// The official PUP maroon as a raw hex value, for canvas/SVG/chart contexts that cannot use the Tailwind
// `pup-maroon` utility. Mirrors --color-pup-maroon in globals.css; keep the two in sync.
export const BRAND_MAROON = '#800000';

// The one CCCMS gold as a raw hex value, for canvas/SVG/chart contexts that cannot use the Tailwind `gold` utility.
// Mirrors --color-gold in globals.css; keep the two in sync.
export const BRAND_GOLD = '#E5B53A';

// The other systems CCCMS connects to. Use the full name first; the short name only after it. "Audit" is only ever the Audit Logs of CCCMS.
export const EXTERNAL_SYSTEMS = {
  SMS: { short: 'ACMS', fullName: 'Academic Compliance and Monitoring System', label: 'Academic Compliance and Monitoring System (ACMS)' },
  FMS: { short: 'FMS', fullName: 'Faculty Management System', label: 'Faculty Management System (FMS)' },
};

/** The readable name of a system code the API sends (the Academic Compliance and Monitoring System (ACMS) is still sent as AUDIT or SMS by backend records). */
export function externalSystemLabel(code) {
  const key = String(code ?? '').toUpperCase();
  if (key === 'AUDIT' || key === 'ACMS') return EXTERNAL_SYSTEMS.SMS.label;
  return EXTERNAL_SYSTEMS[key]?.label ?? String(code ?? '');
}
