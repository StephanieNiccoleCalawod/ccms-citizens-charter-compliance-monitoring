'use client';

import { CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BRAND_GOLD, BRAND_MAROON } from '../../lib/constants/brand.js';

// The one line chart of Insights (compliance trend). Thin 2.5px lines, a quiet grid, no animation,
// a tooltip that lists every series at the hovered period, and an optional 95% Charter target reference line.

/** Series colours: the CCCMS maroon for what happened, a dark gold (passes 3:1 on white) for what is projected, and emerald for benchmark. */
export const SERIES_COLORS = Object.freeze({ actual: BRAND_MAROON, projected: BRAND_GOLD, benchmark: '#16a34a' });

function TrendTooltip({ active, payload, label, series, unit, benchmark }) {
  if (!active || !payload?.length) return null;
  const rows = series.map((s) => ({ s, value: payload.find((p) => p.dataKey === s.key)?.value })).filter((r) => r.value !== null && r.value !== undefined);
  if (rows.length === 0) return null;
  return (
    <div className="rounded-lg border border-line bg-white px-3 py-2 text-sm shadow-md">
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      {rows.map(({ s, value }) => (
        <p key={s.key} className="mt-1 flex items-center gap-2 text-slate-900">
          <svg aria-hidden="true" width="14" height="8" viewBox="0 0 14 8">
            <line x1="1" y1="4" x2="13" y2="4" stroke={s.color} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={s.dashed ? '4 3' : undefined} />
          </svg>
          <span className="font-bold">{value}{unit}</span>
          <span className="text-xs text-slate-500">{s.name}</span>
        </p>
      ))}
      {benchmark != null ? (
        <p className="mt-1 text-xs font-medium text-emerald-700">Charter target: {benchmark}{unit} on time</p>
      ) : null}
    </div>
  );
}

export default function TrendChart({
  data,
  series,
  xKey = 'label',
  unit = '%',
  domain = [0, 100],
  projectedFrom = null,
  benchmark = null,
  ariaLabel,
  height = 240,
}) {
  const last = data.at(-1)?.[xKey];
  return (
    <div role="img" aria-label={ariaLabel} style={{ width: '100%', height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="#EAE3D9" />
          <XAxis dataKey={xKey} tick={{ fontSize: 12, fill: '#64748B' }} tickLine={false} axisLine={{ stroke: '#EAE3D9' }} interval="preserveStartEnd" minTickGap={16} />
          <YAxis
            domain={domain}
            ticks={domain[0] === 0 && domain[1] === 100 ? [0, 25, 50, 75, 100] : undefined}
            width={48}
            tick={{ fontSize: 12, fill: '#64748B' }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v) => `${v}${unit}`}
          />
          {benchmark != null ? (
            <ReferenceLine
              y={benchmark}
              stroke={SERIES_COLORS.benchmark}
              strokeDasharray="4 4"
              strokeWidth={1.5}
              ifOverflow="extendDomain"
              label={{ value: `Target ${benchmark}${unit}`, position: 'insideTopRight', fontSize: 11, fill: '#15803d', fontWeight: 600 }}
            />
          ) : null}
          {projectedFrom ? <ReferenceArea x1={projectedFrom} x2={last} fill="#CBD5E1" fillOpacity={0.35} ifOverflow="extendDomain" label={{ value: 'Estimate', position: 'insideTopRight', fontSize: 11, fill: '#52514e' }} /> : null}
          {projectedFrom ? <ReferenceLine x={projectedFrom} stroke={BRAND_GOLD} strokeDasharray="2 3" /> : null}
          <Tooltip content={<TrendTooltip series={series} unit={unit} benchmark={benchmark} />} cursor={{ stroke: '#c3c2b7' }} />
          {series.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.name}
              stroke={s.color}
              strokeWidth={2.5}
              strokeDasharray={s.dashed ? '6 4' : undefined}
              dot={s.dots === false ? false : { r: 4, stroke: s.color, strokeWidth: 2.5, fill: '#ffffff' }}
              activeDot={{ r: 5.5, stroke: '#ffffff', strokeWidth: 2, fill: s.color }}
              connectNulls={false}
              isAnimationActive={false}
            />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
