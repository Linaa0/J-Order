import { X } from 'lucide-react';
import type { OrderStatus } from '@jgo/shared';
import { FlowSteps } from '../../components/flow';
import { t } from '../../lib/i18n';

/** The five steps of an order as the customer sees them. */
export function OrderProgress({ status }: { status: string }) {
  if (status === 'CANCELLED') {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
        <X className="size-4" />{' '}{t('Order cancelled')}</div>
    );
  }
  return <FlowSteps status={status as OrderStatus} audience="customer" />;
}
