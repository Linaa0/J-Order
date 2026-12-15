import { deliveryStatusLabel, groupStatusLabel, orderStatusLabel, paymentRecordStatusLabel, paymentStatusLabel, stopStatusLabel } from '../lib/labels';
import { t } from '../i18n';
import { Badge, type Tone } from './ui';

const ORDER_TONES: Record<string, Tone> = {
  PENDING: 'amber',
  UNDER_REVIEW: 'orange',
  APPROVED: 'blue',
  REJECTED: 'red',
  PROCESSING: 'indigo',
  READY_FOR_DISPATCH: 'violet',
  ASSIGNED: 'teal',
  OUT_FOR_DELIVERY: 'teal',
  DELIVERED: 'green',
  FAILED_DELIVERY: 'red',
  CANCELLED: 'gray',
};
const PAYMENT_TONES: Record<string, Tone> = { UNPAID: 'amber', PENDING_VERIFICATION: 'orange', PARTIALLY_PAID: 'blue', PAID: 'green', REFUNDED: 'gray' };
const PAYMENT_RECORD_TONES: Record<string, Tone> = { PENDING_VERIFICATION: 'orange', VERIFIED: 'green', FAILED: 'red', REFUNDED: 'gray' };
const DELIVERY_TONES: Record<string, Tone> = { AWAITING_DRIVER: 'amber', SCHEDULED: 'blue', IN_PROGRESS: 'teal', COMPLETED: 'green', PARTIALLY_COMPLETED: 'orange', CANCELLED: 'gray' };
const GROUP_TONES: Record<string, Tone> = { CONFIRMED: 'violet', PLANNED: 'blue', IN_PROGRESS: 'teal', COMPLETED: 'green', CANCELLED: 'gray' };
const STOP_TONES: Record<string, Tone> = { PENDING: 'gray', ARRIVED: 'blue', DELIVERED: 'green', FAILED: 'red', REMOVED: 'gray' };

export const OrderStatusBadge = ({ status }: { status: string }) => <Badge tone={ORDER_TONES[status] ?? 'gray'}>{orderStatusLabel(status)}</Badge>;
export const PaymentStatusBadge = ({ status }: { status: string }) => <Badge tone={PAYMENT_TONES[status] ?? 'gray'}>{paymentStatusLabel(status)}</Badge>;
export const PaymentRecordBadge = ({ status }: { status: string }) => <Badge tone={PAYMENT_RECORD_TONES[status] ?? 'gray'}>{paymentRecordStatusLabel(status)}</Badge>;
export const DeliveryStatusBadge = ({ status }: { status: string }) => <Badge tone={DELIVERY_TONES[status] ?? 'gray'}>{deliveryStatusLabel(status)}</Badge>;
export const GroupStatusBadge = ({ status }: { status: string }) => <Badge tone={GROUP_TONES[status] ?? 'gray'}>{groupStatusLabel(status)}</Badge>;
export const StopStatusBadge = ({ status }: { status: string }) => <Badge tone={STOP_TONES[status] ?? 'gray'}>{stopStatusLabel(status)}</Badge>;
export const ClassificationBadge = ({ value }: { value: string }) =>
  value === 'GROUPED' ? (
    <Badge tone="violet" dot={false}>
      {t('enum.classification.GROUPED')}
    </Badge>
  ) : (
    <Badge tone="gray" dot={false}>
      {t('enum.classification.SINGLE')}
    </Badge>
  );

/** Customer-facing progress steps for an order. */
export const TRACKING_STEPS = [
  { key: 'PLACED', statuses: ['PENDING', 'UNDER_REVIEW'] },
  { key: 'APPROVED', statuses: ['APPROVED'] },
  { key: 'PREPARING', statuses: ['PROCESSING', 'READY_FOR_DISPATCH'] },
  { key: 'SCHEDULED', statuses: ['ASSIGNED'] },
  { key: 'ON_THE_WAY', statuses: ['OUT_FOR_DELIVERY'] },
  { key: 'DELIVERED', statuses: ['DELIVERED'] },
].map((s) => ({ ...s, get label() { return t(`tracking.${s.key}`); } }));
export function trackingIndex(status: string) {
  const i = TRACKING_STEPS.findIndex((s) => s.statuses.includes(status));
  return i;
}
