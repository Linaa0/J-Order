import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { t } from '../lib/i18n';

/** Shared chart styling — one restrained palette across the product. */
export const CHART = {
  primary: '#005499',
  accent: '#e2231a',
  green: '#16a34a',
  red: '#dc2626',
  amber: '#d97706',
  violet: '#7c3aed',
  grid: '#e8eef5',
  axis: '#8798ac',
  series: ['#005499', '#46aae3', '#16a34a', '#d97706', '#e2231a', '#7c3aed', '#0891b2'],
};

const axisProps = { tick: { fill: CHART.axis, fontSize: 11 }, tickLine: false, axisLine: false } as const;
const shortDay = (d: string) => {
  const [, m, day] = d.split('-');
  return `${Number(day)}/${Number(m)}`;
};
const compact = (n: number) => (Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : String(n));

function TooltipBox({ active, payload, label, money }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-ink-200 bg-white px-3 py-2 text-xs shadow-pop">
      <p className="mb-1 font-medium text-ink-700">{label}</p>
      {payload.map((p: any) => (
        <p key={p.dataKey} className="tabular flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ background: p.color }} />
          <span className="text-ink-500">{p.name}</span>
          <span className="ml-auto font-medium text-ink-900">{money?.includes(p.dataKey) ? `RWF ${Number(p.value).toLocaleString()}` : Number(p.value).toLocaleString()}</span>
        </p>
      ))}
    </div>
  );
}

export function TrendChart({ data, series, height = 240, money = [], area = true }: { data: any[]; series: { key: string; name: string; color: string; axis?: 'left' | 'right' }[]; height?: number; money?: string[]; area?: boolean }) {
  const hasRight = series.some((s) => s.axis === 'right');
  const Chart = area ? AreaChart : LineChart;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <Chart data={data} margin={{ top: 8, right: hasRight ? 0 : 8, left: -8, bottom: 0 }}>
        <CartesianGrid stroke={CHART.grid} vertical={false} />
        <XAxis dataKey={data[0]?.day ? 'day' : 'month'} tickFormatter={(d) => (String(d).length === 10 ? shortDay(d) : d)} {...axisProps} minTickGap={16} />
        <YAxis yAxisId="left" tickFormatter={compact} {...axisProps} width={44} allowDecimals={false} />
        {hasRight && <YAxis yAxisId="right" orientation="right" tickFormatter={compact} {...axisProps} width={44} />}
        <Tooltip content={<TooltipBox money={money} />} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
        {series.map((s) =>
          area ? (
            <Area key={s.key} yAxisId={s.axis ?? 'left'} type="monotone" dataKey={s.key} name={t(s.name)} stroke={s.color} fill={s.color} fillOpacity={0.08} strokeWidth={2} dot={false} />
          ) : (
            <Line key={s.key} yAxisId={s.axis ?? 'left'} type="monotone" dataKey={s.key} name={t(s.name)} stroke={s.color} strokeWidth={2} dot={false} />
          ),
        )}
      </Chart>
    </ResponsiveContainer>
  );
}

export function BarsChart({ data, x, series, height = 240, money = [], horizontal = false, stacked = false }: { data: any[]; x: string; series: { key: string; name: string; color: string }[]; height?: number; money?: string[]; horizontal?: boolean; stacked?: boolean }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout={horizontal ? 'vertical' : 'horizontal'} margin={{ top: 8, right: 8, left: horizontal ? 8 : -8, bottom: 0 }}>
        <CartesianGrid stroke={CHART.grid} horizontal={!horizontal} vertical={horizontal} />
        {horizontal ? (
          <>
            <XAxis type="number" tickFormatter={compact} {...axisProps} />
            <YAxis type="category" dataKey={x} {...axisProps} width={120} />
          </>
        ) : (
          <>
            <XAxis dataKey={x} {...axisProps} />
            <YAxis tickFormatter={compact} {...axisProps} width={44} />
          </>
        )}
        <Tooltip content={<TooltipBox money={money} />} cursor={{ fill: '#f6f7f9' }} />
        {series.length > 1 && <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />}
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={t(s.name)} fill={s.color} radius={stacked ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={36} stackId={stacked ? 'a' : undefined} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function DonutChart({ data, height = 200, colors = CHART.series }: { data: { name: string; value: number }[]; height?: number; colors?: string[] }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <div className="relative">
      <ResponsiveContainer width="100%" height={height}>
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="88%" paddingAngle={total ? 2 : 0} stroke="none">
            {data.map((_, i) => (
              <Cell key={i} fill={colors[i % colors.length]} />
            ))}
          </Pie>
          <Tooltip content={<TooltipBox />} />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 grid place-items-center">
        <div className="text-center">
          <p className="tabular text-xl font-semibold">{total.toLocaleString()}</p>
          <p className="text-[11px] text-ink-500">{t('total')}</p>
        </div>
      </div>
      <ul className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: colors[i % colors.length] }} />
            <span className="text-ink-600">{t(d.name)}</span>
            <span className="tabular font-medium">{d.value.toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
