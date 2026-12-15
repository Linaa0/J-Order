import { Check, X } from 'lucide-react';
import { TRACKING_STEPS, trackingIndex } from '../../components/status';
import { cx } from '../../components/ui';
import { t } from '../../i18n';

/** Horizontal (desktop) / vertical (mobile) progress tracker for customers. */
export function OrderProgress({ status }: { status: string }) {
  if (['CANCELLED', 'REJECTED', 'FAILED_DELIVERY'].includes(status)) {
    const label = status === 'CANCELLED' ? t('orders.cancelled') : status === 'REJECTED' ? t('progress.rejected') : t('progress.failed');
    return (
      <div className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
        <X className="size-4" /> {label}
      </div>
    );
  }
  const current = trackingIndex(status);
  return (
    <ol className="grid grid-cols-6 gap-1" aria-label={t('tracking.progress')}>
      {TRACKING_STEPS.map((s, i) => {
        const done = i < current || status === 'DELIVERED';
        const active = i === current && status !== 'DELIVERED';
        return (
          <li key={s.key} className="flex flex-col items-center text-center" aria-current={active ? 'step' : undefined}>
            <div className="flex w-full items-center">
              <span className={cx('h-0.5 flex-1', i === 0 ? 'opacity-0' : done || active ? 'bg-brand' : 'bg-ink-200')} />
              <span className={cx('grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold', done ? 'bg-brand text-white' : active ? 'bg-accent text-white ring-4 ring-accent/20' : 'bg-ink-100 text-ink-400')}>
                {done ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className={cx('h-0.5 flex-1', i === TRACKING_STEPS.length - 1 ? 'opacity-0' : done ? 'bg-brand' : 'bg-ink-200')} />
            </div>
            <span className={cx('mt-1.5 text-[10.5px] leading-tight sm:text-xs', active ? 'font-semibold text-ink-900' : 'text-ink-500')}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
