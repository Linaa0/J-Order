import { and, eq, inArray } from 'drizzle-orm';
import type { NotificationChannel, NotificationEvent, Permission } from '@jgo/shared';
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
import { PROBLEM_CATEGORY_TEXTS, TRANSLATED_TEMPLATES, type MessageLang } from './notificationTexts';
import type { ProblemCategory } from '@jgo/shared';

type Lang = 'en' | MessageLang;

type Severity = 'info' | 'success' | 'warning' | 'error';

export const DEFAULT_TEMPLATES: Record<NotificationEvent, { title: string; body: string; severity: Severity }> = {
  ORDER_RECEIVED: { title: 'Order {{orderNumber}} received', body: 'Thank you! We have received your order {{orderNumber}} for {{total}}. Our sales team will check it shortly.', severity: 'info' },
  ORDER_ACCEPTED: { title: 'Order {{orderNumber}} accepted', body: 'Our sales team accepted your order {{orderNumber}}. Amount still to pay: {{outstanding}}. Your gas leaves the store once payment is confirmed.', severity: 'success' },
  ORDER_CANCELLED: { title: 'Order {{orderNumber}} cancelled', body: 'Order {{orderNumber}} has been cancelled. Reason: {{reason}}', severity: 'warning' },
  PAYMENT_CONFIRMED: { title: 'Payment confirmed', body: 'We have confirmed your payment of {{amount}} for order {{orderNumber}}. Balance: {{outstanding}}.', severity: 'success' },
  PAYMENT_FAILED: { title: 'Payment could not be confirmed', body: 'Payment {{paymentReference}} for order {{orderNumber}} could not be confirmed. Reason: {{reason}}', severity: 'error' },
  ORDER_READY: { title: 'Payment confirmed for {{orderNumber}}', body: 'Your payment is confirmed. Order {{orderNumber}} is at our store and will be handed to a driver soon.', severity: 'info' },
  ORDER_ON_THE_WAY: { title: 'Your gas is on the way', body: 'Order {{orderNumber}} is on the way with {{driverName}} ({{driverPhone}}). When it arrives, confirm you received it or tell us if something is wrong.', severity: 'info' },
  ORDER_DELIVERED: { title: 'Order {{orderNumber}} received', body: 'Order {{orderNumber}} is marked as received. Thank you for choosing Jibu Gas One!', severity: 'success' },
  PROBLEM_RESOLVED: { title: 'Your problem with {{orderNumber}} is resolved', body: 'Our sales team closed the problem you reported on order {{orderNumber}}: {{resolution}}', severity: 'success' },
  ORDER_REDELIVERY: { title: 'We will deliver {{orderNumber}} again', body: 'About the problem you reported: {{resolution}}. Your order is back at our store and will be sent again.', severity: 'info' },
  STAFF_NEW_ORDER: { title: 'New order {{orderNumber}}', body: '{{customerName}} placed an order for {{total}} ({{weight}}). Accept it and choose the delivery way.', severity: 'info' },
  STAFF_PAYMENT_TO_CHECK: { title: 'Payment to check: {{orderNumber}}', body: 'Order {{orderNumber}} is waiting for payment confirmation: {{total}}.', severity: 'info' },
  STAFF_READY_FOR_HANDOVER: { title: 'Trip {{orderNumber}} is ready', body: 'Every order on trip {{orderNumber}} ({{weight}}, {{way}}) is paid. Record the driver and hand it over.', severity: 'info' },
  STAFF_ORDER_TO_PLAN: { title: 'Put {{orderNumber}} on a trip', body: 'Order {{orderNumber}} ({{weight}}, {{way}}) needs to be planned on a trip again.', severity: 'warning' },
  STAFF_PROBLEM_REPORTED: { title: 'Problem reported: {{orderNumber}}', body: '{{customerName}} reported "{{category}}": {{description}}', severity: 'warning' },
  STAFF_LOW_STOCK: { title: 'Low stock: {{productName}}', body: 'Available stock for {{productName}} is {{available}} (threshold {{threshold}}).', severity: 'warning' },
};

export function renderTemplate(text: string, vars: Record<string, unknown>): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => {
    const v = vars[k];
    return v === undefined || v === null || v === '' ? '—' : String(v);
  });
}

/**
 * The wording for an event in a language. An administrator's edited template
 * is used for English (and a template they switch off is off for everyone);
 * the other languages use the built-in translations.
 */
async function loadTemplate(tx: Executor, event: NotificationEvent, channel: NotificationChannel, lang: Lang = 'en') {
  const [row] = await tx
    .select()
    .from(notificationTemplates)
    .where(and(eq(notificationTemplates.event, event), eq(notificationTemplates.channel, channel)));
  if (row && !row.active) return null;
  if (lang !== 'en') {
    // Outbound channels only send when an administrator has set them up for this event.
    if (!row && channel !== 'IN_APP' && channel !== 'EMAIL') return null;
    return TRANSLATED_TEMPLATES[lang][event];
  }
  if (row) return row;
  // E-mail uses the in-app wording unless an administrator wrote a dedicated template.
  if (channel !== 'IN_APP' && channel !== 'EMAIL') return null;
  const d = DEFAULT_TEMPLATES[event];
  return { title: d.title, body: d.body };
}

/** Values shown in the message that themselves need translating. */
function localVars(vars: Record<string, unknown>, lang: Lang) {
  if (lang === 'en' || !vars.categoryCode) return vars;
  return { ...vars, category: PROBLEM_CATEGORY_TEXTS[lang][vars.categoryCode as ProblemCategory] ?? vars.category };
}

async function languageOf(tx: Executor, userId: number): Promise<Lang> {
  const [u] = await tx.select({ language: users.language }).from(users).where(eq(users.id, userId));
  return (u?.language as Lang) ?? 'en';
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
  const lang = await languageOf(tx, userId);
  vars = localVars(vars, lang);
  const tpl = await loadTemplate(tx, event, 'IN_APP', lang);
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
  if (opts.contact) await queueOutbound(tx, event, vars, opts.contact, lang);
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
  lang: Lang = 'en',
) {
  const channels: { channel: NotificationChannel; recipient: string | null | undefined; configured: boolean }[] = [
    { channel: 'SMS', recipient: contact.phone, configured: smsConfigured() },
    { channel: 'EMAIL', recipient: contact.email, configured: config.EMAIL_PROVIDER !== 'none' && !!config.SMTP_URL },
    // WhatsApp messages are sent by staff with click-to-chat links, not by the server.
    { channel: 'WHATSAPP', recipient: contact.phone, configured: false },
  ];
  for (const c of channels) {
    if (!c.recipient) continue;
    const tpl = await loadTemplate(tx, event, c.channel, lang);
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
    .selectDistinct({ id: users.id, language: users.language })
    .from(users)
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, users.roleId))
    .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(and(eq(permissions.code, permission), eq(users.status, 'ACTIVE')));
  if (!recipients.length) return;
  // Each person gets the message in their own language.
  for (const lang of [...new Set(recipients.map((r) => r.language as Lang))]) {
    const tpl = await loadTemplate(tx, event, 'IN_APP', lang);
    if (!tpl) continue;
    const v = localVars(vars, lang);
    const title = renderTemplate(tpl.title, v).slice(0, 200);
    const body = renderTemplate(tpl.body, v);
    await tx.insert(notifications).values(
      recipients.filter((r) => r.language === lang).map((r) => ({ userId: r.id, event, title, body, link: link ?? null, severity: DEFAULT_TEMPLATES[event].severity })),
    );
  }
}

export async function notifyUsers(tx: Executor, userIds: number[], event: NotificationEvent, vars: Record<string, unknown>, link?: string) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  const active = await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, ids), eq(users.status, 'ACTIVE')));
  for (const u of active) await notifyUser(tx, u.id, event, vars, { link });
}
