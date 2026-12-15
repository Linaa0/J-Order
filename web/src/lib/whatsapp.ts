import { formatMoney, whatsappLink } from '@jgo/shared';
import { t } from '../i18n';
import { fmtDate, fmtWindow } from './format';

interface OrderLike {
  id: number;
  orderNumber: string;
  items: { productName?: string; name?: string; quantity: number }[];
  total: string | number;
  deliveryAddressLine: string;
  deliveryLandmark?: string | null;
  preferredDate?: string | null;
  preferredWindowStart?: string | null;
  preferredWindowEnd?: string | null;
  paymentMethod?: { name: string } | null;
}

/** The pre-filled WhatsApp message a customer sends to the company for an order. */
export function orderWhatsAppMessage(o: OrderLike, customerName?: string | null): string {
  const origin = window.location.origin;
  const items = o.items.map((i) => `• ${i.quantity} × ${i.productName ?? i.name}`).join('\n');
  const when = o.preferredDate ? `${fmtDate(o.preferredDate)} · ${fmtWindow(o.preferredWindowStart, o.preferredWindowEnd)}` : t('orders.deliveryEarliest');
  return [
    t('whatsapp.orderGreeting'),
    '',
    `${t('whatsapp.orderNumber')}: ${o.orderNumber}`,
    customerName ? `${t('whatsapp.customer')}: ${customerName}` : null,
    items,
    `${t('whatsapp.total')}: ${formatMoney(o.total)}`,
    `${t('whatsapp.deliverTo')}: ${o.deliveryAddressLine}${o.deliveryLandmark ? ` (${o.deliveryLandmark})` : ''}`,
    `${t('whatsapp.when')}: ${when}`,
    o.paymentMethod ? `${t('whatsapp.payment')}: ${o.paymentMethod.name}` : null,
    '',
    `${t('whatsapp.staffLink')}: ${origin}/admin/orders/${o.id}`,
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/** Link for staff to message a customer about their order with its current status. */
export function customerUpdateLink(phone: string | null | undefined, o: { id: number; orderNumber: string }, name: string | null | undefined, status: string, payment: string) {
  const msg = t('whatsapp.customerUpdate', {
    name: name ?? '',
    orderNumber: o.orderNumber,
    status,
    payment,
    link: `${window.location.origin}/app/orders/${o.id}`,
  });
  return whatsappLink(phone, msg);
}
