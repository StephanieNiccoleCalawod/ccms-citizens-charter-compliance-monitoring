export default function QueueOfficeSelect({ id, value, offices, onChange, placeholder = 'Choose an office...' }) {
  return <select id={id} data-testid="queue-office-select" className="input select-chevron font-sans text-sm font-medium text-[#202938]" value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">{placeholder}</option>
    {(offices ?? []).map((office) => <option key={office.office_id} value={office.office_id}>{office.office_name}</option>)}
  </select>;
}
