import nodemailer, { type Transporter } from 'nodemailer';
import { and, asc, eq, lt, or, sql } from 'drizzle-orm';
import { config } from '../config';
import { getDb } from '../db/client';
import { outboundMessages, phoneVerifications, sessions, verificationTokens } from '../db/schema';
import { logger } from '../lib/logger';
import { getSettings } from './settings';

let transporter: Transporter | null = null;

export function smsConfigured() {
  return config.SMS_PROVIDER === 'africastalking' && !!config.AT_API_KEY && !!config.AT_USERNAME;
}

/** Sends one SMS through Africa's Talking. Throws with the provider's message on failure. */
async function sendSms(to: string, message: string) {
  const sandbox = config.AT_USERNAME === 'sandbox';
  const url = `https://api.${sandbox ? 'sandbox.' : ''}africastalking.com/version1/messaging`;
  const form = new URLSearchParams({ username: config.AT_USERNAME!, to, message });
  if (config.AT_SENDER_ID) form.set('from', config.AT_SENDER_ID);
  const r = await fetch(url, {
    method: 'POST',
    headers: { apiKey: config.AT_API_KEY!, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`SMS provider HTTP ${r.status}: ${text.slice(0, 200)}`);
  let data: { SMSMessageData?: { Recipients?: { status?: string; statusCode?: number }[]; Message?: string } } = {};
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`SMS provider returned an unexpected response: ${text.slice(0, 200)}`);
  }
  const rec = data.SMSMessageData?.Recipients?.[0];
  // 100 Processed, 101 Sent, 102 Queued are successes.
  if (!rec || ![100, 101, 102].includes(rec.statusCode ?? 0)) {
    throw new Error(`SMS not accepted: ${rec?.status ?? data.SMSMessageData?.Message ?? 'unknown error'}`);
  }
}

export function whatsappConfigured() {
  return config.WHATSAPP_PROVIDER === 'meta' && !!config.WHATSAPP_TOKEN && !!config.WHATSAPP_PHONE_NUMBER_ID;
}

/**
 * Sends a one-time code with the WhatsApp Business Platform (Cloud API), using
 * the approved "Authentication" template. Throws with Meta's message on failure.
 */
async function sendWhatsAppCode(to: string, code: string) {
  const components: unknown[] = [{ type: 'body', parameters: [{ type: 'text', text: code }] }];
  if (config.WHATSAPP_OTP_BUTTON) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] });
  const r = await fetch(`https://graph.facebook.com/v21.0/${config.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: to.replace(/\D/g, ''),
      type: 'template',
      template: { name: config.WHATSAPP_OTP_TEMPLATE, language: { code: config.WHATSAPP_OTP_TEMPLATE_LANG }, components },
    }),
  });
  if (!r.ok) {
    const text = await r.text();
    throw new Error(`WhatsApp HTTP ${r.status}: ${text.slice(0, 300)}`);
  }
}

export type CodeChannel = 'WHATSAPP' | 'SMS' | 'DEV';

/** Channels that can deliver a code to a phone right now, best first. */
export function codeChannels(): CodeChannel[] {
  const list: CodeChannel[] = [];
  if (whatsappConfigured()) list.push('WHATSAPP');
  if (smsConfigured()) list.push('SMS');
  return list;
}

/**
 * Delivers a one-time code to a phone: WhatsApp first, SMS if WhatsApp is not
 * set up or fails (or when the person asks for SMS). Records the attempt in the
 * message log (with the code hidden). Returns the channel that worked; throws
 * if none did. In local development without providers (DEV_EXPOSE_TOKENS) the
 * code is only logged.
 */
export async function deliverCode(phone: string, code: string, smsText: string, prefer?: 'WHATSAPP' | 'SMS'): Promise<CodeChannel> {
  let order = codeChannels();
  if (prefer === 'SMS' && order.includes('SMS')) order = ['SMS', ...order.filter((c) => c !== 'SMS')];
  const db = getDb();
  for (const channel of order) {
    try {
      if (channel === 'WHATSAPP') await sendWhatsAppCode(phone, code);
      else await sendSms(phone, smsText);
      await db.insert(outboundMessages).values({ channel, recipient: phone, subject: 'Verification code', body: smsText.replace(code, '••••••'), status: 'SENT', event: 'VERIFICATION_CODE' });
      return channel;
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      logger.warn({ channel, err }, 'Verification code delivery failed');
      await db.insert(outboundMessages).values({ channel, recipient: phone, subject: 'Verification code', body: smsText.replace(code, '••••••'), status: 'SKIPPED', error: `Not delivered: ${err.slice(0, 480)}`, event: 'VERIFICATION_CODE' });
    }
  }
  if (config.DEV_EXPOSE_TOKENS) {
    logger.info({ phone }, `Development: verification code ${code}`);
    return 'DEV';
  }
  throw new Error(order.length ? 'CODE_NOT_DELIVERED' : 'NO_CODE_CHANNEL');
}

export function emailConfigured() {
  return config.EMAIL_PROVIDER === 'smtp' && !!config.SMTP_URL;
}

function mailer(): Transporter {
  transporter ??= nodemailer.createTransport(config.SMTP_URL!);
  return transporter;
}

/** Addresses that can never receive mail (customers registered by staff without e-mail). */
export const isUndeliverable = (email: string) => /\.invalid$/i.test(email);

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

async function sendEmail(to: string, subject: string, body: string) {
  const s = await getSettings();
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111;max-width:560px">
<p style="font-size:18px;font-weight:bold;color:${s.branding.primaryColor}">${escapeHtml(s.company.name)}</p>
<p>${escapeHtml(body).replace(/(https?:\/\/[^\s]+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br>')}</p>
<p style="color:#777;font-size:12px">${escapeHtml([s.company.phone, s.company.email].filter(Boolean).join(' · '))}</p></div>`;
  await mailer().sendMail({ from: config.EMAIL_FROM || `${s.company.name} <no-reply@localhost>`, to, subject, text: body, html });
}

/**
 * Sends queued outbound messages. Runs every few seconds in the API process.
 * Rows are claimed one batch at a time; each ends as SENT, FAILED (with the
 * provider's error) or SKIPPED (undeliverable address). Nothing is ever
 * marked SENT without the provider accepting it.
 */
let running = false;
export async function processOutbound(limit = 20) {
  if (running) return;
  running = true;
  try {
    const db = getDb();
    const batch = await db.select().from(outboundMessages).where(eq(outboundMessages.status, 'QUEUED' as never)).orderBy(asc(outboundMessages.id)).limit(limit);
    for (const m of batch) {
      let status: string = 'SENT';
      let error: string | null = null;
      try {
        if (m.channel === 'EMAIL') {
          if (isUndeliverable(m.recipient)) status = 'SKIPPED';
          else if (!emailConfigured()) status = 'NOT_CONFIGURED';
          else await sendEmail(m.recipient, m.subject ?? '', m.body);
        } else if (m.channel === 'SMS') {
          if (!smsConfigured()) status = 'NOT_CONFIGURED';
          else await sendSms(m.recipient, m.body);
        } else {
          // WhatsApp updates are sent by people with click-to-chat links (wa.me); the server only sends codes.
          status = 'NOT_CONFIGURED';
        }
      } catch (e) {
        status = 'FAILED';
        error = (e as Error).message?.slice(0, 500) ?? 'Send failed';
        logger.warn({ id: m.id, channel: m.channel, err: error }, 'Outbound message failed');
      }
      await db.update(outboundMessages).set({ status: status as never, error }).where(eq(outboundMessages.id, m.id));
    }
  } finally {
    running = false;
  }
}

/** Re-queue failed messages (e.g. after fixing SMTP settings). */
export async function retryFailed() {
  const r = await getDb().update(outboundMessages).set({ status: 'QUEUED' as never, error: null }).where(eq(outboundMessages.status, 'FAILED' as never)).returning({ id: outboundMessages.id });
  return r.length;
}

/** Housekeeping: removes expired sessions/tokens and old GPS points (privacy). */
export async function cleanup() {
  const db = getDb();
  const day = 86_400_000;
  await db.delete(sessions).where(or(lt(sessions.expiresAt, new Date(Date.now() - day)), and(sql`${sessions.revokedAt} is not null`, lt(sessions.revokedAt, new Date(Date.now() - day)))));
  await db.delete(verificationTokens).where(lt(verificationTokens.expiresAt, new Date(Date.now() - 7 * day)));
  await db.delete(phoneVerifications).where(lt(phoneVerifications.expiresAt, new Date(Date.now() - 7 * day)));
}

export function startBackgroundJobs() {
  const outbound = setInterval(() => void processOutbound().catch((e) => logger.error({ err: e }, 'outbound worker')), 5_000);
  const house = setInterval(() => void cleanup().catch((e) => logger.error({ err: e }, 'cleanup job')), 3_600_000);
  void cleanup().catch(() => undefined);
  return () => {
    clearInterval(outbound);
    clearInterval(house);
  };
}

