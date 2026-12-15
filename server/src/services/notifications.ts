import { and, eq, inArray } from 'drizzle-orm';
import { isLanguage, type Language, type NotificationChannel, type NotificationEvent, type Permission } from '@jgo/shared';
import { TRANSLATED_TEMPLATES } from './notificationTranslations';
import type { Executor } from '../db/client';
import {
  notificationTemplates,
  notifications,
  outboundMessages,
  permissions,
  rolePermissions,
  users,
} from '../db/schema';
import { config } from '../config';
import { smsConfigured } from './messaging';

type Severity = 'info' | 'success' | 'warning' | 'error';

export const DEFAULT_TEMPLATES: Record<NotificationEvent, { title: string; body: string; severity: Severity }> = {
  ORDER_RECEIVED: { title: 'Order {{orderNumber}} received', body: 'Thank you! We have received your order {{orderNumber}} for {{total}}. Our team will review it shortly.', severity: 'info' },
  ORDER_APPROVED: { title: 'Order {{orderNumber}} approved', body: 'Your order {{orderNumber}} has been approved and is being prepared.', severity: 'success' },
  ORDER_REJECTED: { title: 'Order {{orderNumber}} could not be accepted', body: 'Unfortunately your order {{orderNumber}} was not accepted. Reason: {{reason}}', severity: 'error' },
  ORDER_CANCELLED: { title: 'Order {{orderNumber}} cancelled', body: 'Order {{orderNumber}} has been cancelled. Reason: {{reason}}', severity: 'warning' },
  PAYMENT_PENDING: { title: 'Payment pending for {{orderNumber}}', body: 'Your order {{orderNumber}} has an outstanding balance of {{outstanding}}.', severity: 'warning' },
  PAYMENT_CONFIRMED: { title: 'Payment confirmed', body: 'We have confirmed your payment of {{amount}} for order {{orderNumber}}. Balance: {{outstanding}}.', severity: 'success' },
  PAYMENT_FAILED: { title: 'Payment could not be verified', body: 'Payment {{paymentReference}} for order {{orderNumber}} could not be verified. Reason: {{reason}}', severity: 'error' },
  PREPARATION_STARTED: { title: 'Order {{orderNumber}} in preparation', body: 'We have started preparing your order {{orderNumber}}.', severity: 'info' },
  DELIVERY_SCHEDULED: { title: 'Delivery scheduled', body: 'Order {{orderNumber}} is scheduled for delivery on {{date}} (estimated arrival {{eta}}).', severity: 'info' },
  DRIVER_ASSIGNED: { title: 'Driver assigned', body: '{{driverName}} will deliver your order {{orderNumber}} in truck {{truck}}.', severity: 'info' },
  DELIVERY_STARTED: { title: 'Your order is on the way', body: 'Order {{orderNumber}} is out for delivery with {{driverName}}.', severity: 'info' },
  DELIVERY_COMPLETED: { title: 'Order {{orderNumber}} delivered', body: 'Your order {{orderNumber}} was delivered. Thank you for choosing Jibu Gas One!', severity: 'success' },
  DELIVERY_FAILED: { title: 'Delivery unsuccessful', body: 'We could not deliver order {{orderNumber}} ({{reason}}). Our team will contact you to reschedule.', severity: 'error' },
  STAFF_NEW_ORDER: { title: 'New order {{orderNumber}}', body: '{{customerName}} placed an order for {{total}} ({{weight}}). It requires review.', severity: 'info' },
  STAFF_PAYMENT_SUBMITTED: { title: 'Payment to verify', body: '{{customerName}} submitted {{amount}} for order {{orderNumber}} (ref {{providerReference}}).', severity: 'info' },
  STAFF_READY_FOR_DISPATCH: { title: 'Order ready for dispatch', body: 'Order {{orderNumber}} ({{weight}}) is ready to be planned for delivery.', severity: 'info' },
  STAFF_LOW_STOCK: { title: 'Low stock: {{productName}}', body: 'Available stock for {{productName}} is {{available}} (threshold {{threshold}}).', severity: 'warning' },
  STAFF_TRUCK_UNAVAILABLE: { title: 'Truck {{truck}} unavailable', body: 'Truck {{truck}} is now {{status}}.', severity: 'warning' },
  STAFF_DELIVERY_FAILED: { title: 'Delivery failed: {{orderNumber}}', body: 'Stop for {{customerName}} on {{deliveryReference}} failed: {{reason}}.', severity: 'error' },
  STAFF_DELIVERY_ISSUE: { title: 'Issue reported on {{deliveryReference}}', body: '{{driverName}} reported a {{category}} issue: {{description}}', severity: 'warning' },
  DRIVER_TRIP_ASSIGNED: { title: 'New trip {{deliveryReference}}', body: 'You have been assigned trip {{deliveryReference}} on {{date}} with {{stops}} stop(s), truck {{truck}}.', severity: 'info' },
};

export function renderTemplate(text: string, vars: Record<string, unknown>): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => {
    const v = vars[k];
    return v === undefined || v === null || v === '' ? '—' : String(v);
  });
}

async function loadTemplate(tx: Executor, event: NotificationEvent, channel: NotificationChannel, language: string = 'en') {
  const [row] = await tx
    .select()
    .from(notificationTemplates)
    .where(and(eq(notificationTemplates.event, event), eq(notificationTemplates.channel, channel)));
  if (row) return row.active ? row : null;
  // E-mail uses the in-app wording unless an administrator wrote a dedicated template.
  if (channel !== 'IN_APP' && channel !== 'EMAIL') return null;
  // No custom template: use the default wording in the recipient's language.
  const translated = language !== 'en' && isLanguage(language) ? TRANSLATED_TEMPLATES[language as Exclude<Language, 'en'>][event] : null;
  const d = translated ?? DEFAULT_TEMPLATES[event];
  return { title: d.title, body: d.body };
}

interface NotifyOptions {
  link?: string | null;
  /** Contact details for outbound channels (SMS / e-mail / WhatsApp). */
  contact?: { phone?: string | null; email?: string | null };
}

/** In-app notification for one user, plus any active outbound-channel templates. */
export async function notifyUser(
  tx: Executor,
  userId: number,
  event: NotificationEvent,
  vars: Record<string, unknown>,
  opts: NotifyOptions = {},
) {
  const [u] = await tx.select({ language: users.preferredLanguage }).from(users).where(eq(users.id, userId));
  const tpl = await loadTemplate(tx, event, 'IN_APP', u?.language);
  if (tpl) {
    await tx.insert(notifications).values({
      userId,
      event,
      title: renderTemplate(tpl.title, vars).slice(0, 200),
      body: renderTemplate(tpl.body, vars),
      link: opts.link ?? null,
      severity: DEFAULT_TEMPLATES[event].severity,
    });
  }
  if (opts.contact) await queueOutbound(tx, event, vars, opts.contact);
}

/**
 * Outbound channels. No SMS / e-mail / WhatsApp provider is configured by
 * default, so messages are recorded with status NOT_CONFIGURED — they are
 * never reported as sent. Plugging in a provider means implementing a sender
 * here and marking rows SENT / FAILED.
 */
async function queueOutbound(
  tx: Executor,
  event: NotificationEvent,
  vars: Record<string, unknown>,
  contact: { phone?: string | null; email?: string | null },
) {
  const channels: { channel: NotificationChannel; recipient: string | null | undefined; configured: boolean }[] = [
    { channel: 'SMS', recipient: contact.phone, configured: smsConfigured() },
    { channel: 'EMAIL', recipient: contact.email, configured: config.EMAIL_PROVIDER !== 'none' && !!config.SMTP_URL },
    { channel: 'WHATSAPP', recipient: contact.phone, configured: config.WHATSAPP_PROVIDER !== 'none' },
  ];
  for (const c of channels) {
    if (!c.recipient) continue;
    const tpl = await loadTemplate(tx, event, c.channel);
    if (!tpl) continue;
    await tx.insert(outboundMessages).values({
      channel: c.channel,
      recipient: c.recipient,
      subject: renderTemplate(tpl.title, vars).slice(0, 200),
      body: renderTemplate(tpl.body, vars),
      status: c.configured ? 'QUEUED' : 'NOT_CONFIGURED',
      event,
    });
  }
}

/** Notifies every active staff user holding the given permission. */
export async function notifyStaff(
  tx: Executor,
  permission: Permission,
  event: NotificationEvent,
  vars: Record<string, unknown>,
  link?: string,
) {
  const recipients = await tx
    .selectDistinct({ id: users.id, language: users.preferredLanguage })
    .from(users)
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, users.roleId))
    .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(and(eq(permissions.code, permission), eq(users.status, 'ACTIVE')));
  await insertForRecipients(tx, recipients, event, vars, link);
}

/** One in-app notification per recipient, each in that person's language. */
async function insertForRecipients(tx: Executor, recipients: { id: number; language: string }[], event: NotificationEvent, vars: Record<string, unknown>, link?: string) {
  if (!recipients.length) return;
  const byLang = new Map<string, number[]>();
  for (const r of recipients) byLang.set(r.language, [...(byLang.get(r.language) ?? []), r.id]);
  for (const [language, ids] of byLang) {
    const tpl = await loadTemplate(tx, event, 'IN_APP', language);
    if (!tpl) continue;
    const title = renderTemplate(tpl.title, vars).slice(0, 200);
    const body = renderTemplate(tpl.body, vars);
    await tx.insert(notifications).values(ids.map((id) => ({ userId: id, event, title, body, link: link ?? null, severity: DEFAULT_TEMPLATES[event].severity })));
  }
}

export async function notifyUsers(tx: Executor, userIds: number[], event: NotificationEvent, vars: Record<string, unknown>, link?: string) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  const active = await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, ids), eq(users.status, 'ACTIVE')));
  for (const u of active) await notifyUser(tx, u.id, event, vars, { link });
}
