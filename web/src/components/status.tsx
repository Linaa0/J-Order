import { CUSTOMER_STATUS_LABELS, ORDER_STATUS_LABELS, PAYMENT_RECORD_STATUS_LABELS, PAYMENT_STATUS_LABELS, findWay } from '@jgo/shared';
import { Bike, Truck } from 'lucide-react';
import { useConfig } from '../lib/branding';
import { Badge, cx, type Tone } from './ui';
import { t } from '../lib/i18n';

const ORDER_TONES: Record<string, Tone> = {
  NEW: 'amber',
  AWAITING_PAYMENT: 'orange',
  READY_AT_STORE: 'violet',
  ON_THE_WAY: 'teal',
  DELIVERED: 'green',
  PROBLEM_REPORTED: 'red',
  RESOLVED: 'green',
  CANCELLED: 'gray',
};
const PAYMENT_TONES: Record<string, Tone> = { UNPAID: 'amber', PENDING_VERIFICATION: 'orange', PARTIALLY_PAID: 'blue', PAID: 'green', REFUNDED: 'gray' };
const PAYMENT_RECORD_TONES: Record<string, Tone> = { PENDING_VERIFICATION: 'orange', VERIFIED: 'green', FAILED: 'red', REFUNDED: 'gray' };

export const OrderStatusBadge = ({ status, customer }: { status: string; customer?: boolean }) => (
  <Badge tone={ORDER_TONES[status] ?? 'gray'}>{t((customer ? CUSTOMER_STATUS_LABELS : ORDER_STATUS_LABELS)[status as keyof typeof ORDER_STATUS_LABELS] ?? status)}</Badge>
);
export const PaymentStatusBadge = ({ status }: { status: string }) => (
  <Badge tone={PAYMENT_TONES[status] ?? 'gray'}>{t(PAYMENT_STATUS_LABELS[status as keyof typeof PAYMENT_STATUS_LABELS]) ?? status}</Badge>
);
export const PaymentRecordBadge = ({ status }: { status: string }) => (
  <Badge tone={PAYMENT_RECORD_TONES[status] ?? 'gray'}>{t(PAYMENT_RECORD_STATUS_LABELS[status as keyof typeof PAYMENT_RECORD_STATUS_LABELS]) ?? status}</Badge>
);

/** "First Cycle" / "First Truck" / "Second Truck", with an icon; a dash when not chosen yet. */
export function DeliveryWayBadge({ way, className }: { way: string | null | undefined; className?: string }) {
  const { deliveryWays } = useConfig();
  const w = findWay(deliveryWays, way);
  if (!w) return <span className={cx('text-xs text-ink-400', className)}>{t('Not chosen yet')}</span>;
  const Icon = w.code === 'CYCLE' ? Bike : Truck;
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-md bg-brand/8 px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-brand', className)}>
      <Icon className="size-3.5" />
      {w.label}
    </span>
  );
}
