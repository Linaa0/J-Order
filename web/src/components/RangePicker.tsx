import { CalendarRange } from 'lucide-react';
import { Input, Select } from './ui';
import { t } from '../i18n';

export type Preset = 'today' | 'yesterday' | 'this_week' | 'this_month' | 'last_month' | 'last_30_days' | 'custom';
export interface RangeValue {
  preset: Preset;
  from?: string;
  to?: string;
}

export const PRESET_LABELS: Record<Preset, string> = {
  get today() { return t('range.today'); },
  get yesterday() { return t('range.yesterday'); },
  get this_week() { return t('range.thisWeek'); },
  get this_month() { return t('range.thisMonth'); },
  get last_month() { return t('range.lastMonth'); },
  get last_30_days() { return t('range.last30'); },
  get custom() { return t('range.custom'); },
};

export function RangePicker({ value, onChange }: { value: RangeValue; onChange: (v: RangeValue) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative">
        <CalendarRange className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-400" />
        <Select aria-label={t('range.label')} className="w-44 pl-8" value={value.preset} onChange={(e) => onChange({ preset: e.target.value as Preset, from: value.from, to: value.to })}>
          {Object.entries(PRESET_LABELS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </Select>
      </div>
      {value.preset === 'custom' && (
        <>
          <Input type="date" aria-label={t('range.from')} className="w-40" value={value.from ?? ''} onChange={(e) => onChange({ ...value, from: e.target.value })} />
          <span className="text-ink-400">–</span>
          <Input type="date" aria-label={t('range.to')} className="w-40" value={value.to ?? ''} onChange={(e) => onChange({ ...value, to: e.target.value })} />
        </>
      )}
    </div>
  );
}

export const rangeQuery = (r: RangeValue) => ({ preset: r.preset, from: r.preset === 'custom' ? r.from : undefined, to: r.preset === 'custom' ? r.to : undefined });
