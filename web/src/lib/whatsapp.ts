import { whatsappLink } from '@jgo/shared';
import { t } from './i18n';
import { fmtDate, fmtWindow, formatMoney } from './format';

interface OrderLike {
  id: number;
  orderNumber: string;
  items: { productName?: string; quantity: number }[];
  total: string | number;
  deliveryAddressLine: string;
  deliveryLandmark?: string | null;
  preferredDate?: string | null;
  preferredWindowStart?: string | null;
  preferredWindowEnd?: string | null;
}

/** The pre-filled WhatsApp message a customer sends to the company about an order. */
export function orderWhatsAppMessage(o: OrderLike, customerName?: string | null): string {
  const items = o.items.map((i) => `• ${i.quantity} × ${i.productName ?? ''}`).join('\n');
  const when = o.preferredDate ? `${fmtDate(o.preferredDate)} · ${fmtWindow(o.preferredWindowStart, o.preferredWindowEnd)}` : t('Earliest available delivery');
  return [
    t('Hello Jibu Gas One, I have placed an order.'),
    '',
    t('Order: {order}', { order: o.orderNumber }),
    customerName ? t('Name: {name}', { name: customerName }) : null,
    items,
    t('Total: {amount}', { amount: formatMoney(o.total) }),
    t('Deliver to: {address}', { address: `${o.deliveryAddressLine}${o.deliveryLandmark ? ` (${o.deliveryLandmark})` : ''}` }),
    t('When: {when}', { when }),
    '',
    `${window.location.origin}/admin/orders/${o.id}`,
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/** Link for staff to message a customer about their order, with its current status. */
export function customerUpdateLink(phone: string | null | undefined, o: { id: number; orderNumber: string }, name: string | null | undefined, status: string, payment: string) {
  const msg = t('Hello {name}, this is Jibu Gas One about your order {order}. Status: {status}. Payment: {payment}. Follow it here: {link}', {
    name: name ?? '',
    order: o.orderNumber,
    status,
    payment,
    link: `${window.location.origin}/app/orders/${o.id}`,
  });
  return whatsappLink(phone, msg);
}
