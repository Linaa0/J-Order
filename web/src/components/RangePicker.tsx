import { CalendarRange } from 'lucide-react';
import { Input, Select } from './ui';
import { t } from '../lib/i18n';

export type Preset = 'today' | 'yesterday' | 'this_week' | 'this_month' | 'last_month' | 'last_30_days' | 'custom';
export interface RangeValue {
  preset: Preset;
  from?: string;
  to?: string;
}

export const PRESET_LABELS: Record<Preset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  this_week: 'This week',
  this_month: 'This month',
  last_month: 'Last month',
  last_30_days: 'Last 30 days',
  custom: 'Custom range',
};

export function RangePicker({ value, onChange }: { value: RangeValue; onChange: (v: RangeValue) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative">
        <CalendarRange className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-400" />
        <Select aria-label={t('Date range')} className="w-44 pl-8" value={value.preset} onChange={(e) => onChange({ preset: e.target.value as Preset, from: value.from, to: value.to })}>
          {Object.entries(PRESET_LABELS).map(([k, l]) => (
            <option key={k} value={k}>
              {t(l)}
            </option>
          ))}
        </Select>
      </div>
      {value.preset === 'custom' && (
        <>
          <Input type="date" aria-label={t('From')} className="w-40" value={value.from ?? ''} onChange={(e) => onChange({ ...value, from: e.target.value })} />
          <span className="text-ink-400">–</span>
          <Input type="date" aria-label={t('To')} className="w-40" value={value.to ?? ''} onChange={(e) => onChange({ ...value, to: e.target.value })} />
        </>
      )}
    </div>
  );
}

export const rangeQuery = (r: RangeValue) => ({ preset: r.preset, from: r.preset === 'custom' ? r.from : undefined, to: r.preset === 'custom' ? r.to : undefined });
