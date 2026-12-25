import { t } from './i18n';

/**
 * Server messages arrive in English; show them in the chosen language.
 * Fixed messages are looked up directly; messages that carry a value (an
 * order number, a weight, a number of days) are matched by pattern.
 */
const PATTERNS: [RegExp, string, string[]][] = [
  [/^(.+) not found\.$/, '{what} not found.', ['what']],
  [/^Too small: expected string to have >=(\d+) characters?$/, 'Enter at least {n} characters.', ['n']],
  [/^Too big: expected string to have <=(\d+) characters?$/, 'Use at most {n} characters.', ['n']],
  [/^Too small: expected number to be >=?(\S+)$/, 'Must be at least {n}.', ['n']],
  [/^Too big: expected number to be <=?(\S+)$/, 'Must be at most {n}.', ['n']],
  [/^Too small: expected array to have >=?\d+ items?$/, 'Choose at least one.', []],
  [/^Invalid input: expected .* received undefined$/, 'This field is required.', []],
  [/^Invalid input.*$/, 'Check this value.', []],
  [/^Must be at least (\S+)$/, 'Must be at least {n}.', ['n']],
  [/^Must be at most (\S+)$/, 'Must be at most {n}.', ['n']],
  [/^Must be a non-negative number with at most (\d+) decimals$/, 'Enter a number with at most {n} decimals.', ['n']],
  [/^Please wait (\d+) seconds before asking for a new code\.$/, 'Please wait {n} seconds before asking for a new code.', ['n']],
  [/^Request failed \((\d+)\)$/, 'Request failed ({n}). Please try again.', ['n']],
  [/^(.+) only delivers (in Kigali|outside Kigali)\. Choose a delivery way for (.+)\.$/, '{way} only delivers {where}. Choose a delivery way for {area}.', ['way', 'where', 'area']],
  [/^Deliveries can be scheduled at most (\d+) days ahead\.$/, 'Deliveries can be scheduled at most {n} days ahead.', ['n']],
  [/^Enter the (.+) transaction reference so we can verify your payment\.$/, 'Enter the {method} transaction reference so we can verify your payment.', ['method']],
  [/^Same-day deliveries need at least (\d+) hour\(s\) notice for the selected window\.$/, 'Same-day deliveries need at least {n} hour(s) notice for the selected window.', ['n']],
  [/^The maximum quantity per product is (\d+)\. Contact us for larger orders\.$/, 'The maximum quantity per product is {n}. Contact us for larger orders.', ['n']],
  [/^(.+) is already registered with this phone number\.$/, '{name} is already registered with this phone number.', ['name']],
  [/^(.+) can't be added: already in a trip, not accepted yet, or already on the road\. Refresh the list\.$/, '{orders} cannot be added: already in a trip, not accepted yet, or already on the road. Refresh the list.', ['orders']],
  [/^(.+?) is below the (.+?) minimum\..*$/, '{weight} is below the {min} minimum.', ['weight', 'min']],
  [/^Not enough stock in the store for (.+)\. Record the incoming stock first\.$/, 'Not enough stock in the store for {items}. Record the incoming stock first.', ['items']],
  [/^Payment is already (.+)\.$/, 'This payment has already been processed.', []],
  [/^Problems can be reported up to (\d+) days after delivery\. Please call us\.$/, 'Problems can be reported up to {n} days after delivery. Please call us.', ['n']],
  [/^Still waiting for payment: (.+?)\. Hand over once Finance confirms.*$/, 'Still waiting for payment: {orders}. Hand over once Finance confirms, or ask Sales to take them out of the trip.', ['orders']],
  [/^([\w.]+): (.+)$/, '{message}', ['field', 'message']],
];

export function localizeMessage(message: string): string {
  if (!message) return message;
  const direct = t(message);
  if (direct !== message) return direct;
  for (const [re, key, names] of PATTERNS) {
    const m = message.match(re);
    if (!m) continue;
    const vars: Record<string, string> = {};
    names.forEach((n, i) => (vars[n] = m[i + 1]));
    if (key === '{message}') return localizeMessage(vars.message);
    if (vars.what) vars.what = t(vars.what);
    if (vars.where) vars.where = t(vars.where);
    if (vars.area) vars.area = t(vars.area);
    if (vars.method) vars.method = t(vars.method);
    return t(key, vars);
  }
  return message;
}

export class ApiError extends Error {
  public serverMessage: string;
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(localizeMessage(message));
    this.serverMessage = message;
  }
  get fields(): Record<string, string> {
    const f: Record<string, string> = this.details?.fields ?? {};
    return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, localizeMessage(v)]));
  }
}

type Json = Record<string, unknown> | unknown[];

async function request<T>(method: string, url: string, body?: Json | FormData): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'jgo-web' };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(`/api${url}`, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Unable to reach the server. Check your connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    const e = data?.error;
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? `Request failed (${res.status})`, e?.details);
  }
  return data as T;
}

export const api = {
  get: <T = any>(url: string) => request<T>('GET', url),
  post: <T = any>(url: string, body?: Json | FormData) => request<T>('POST', url, body ?? {}),
  put: <T = any>(url: string, body?: Json) => request<T>('PUT', url, body ?? {}),
  del: <T = any>(url: string) => request<T>('DELETE', url),
};

/** Builds a query string, dropping empty values. Arrays are comma-joined. */
export function qs(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
    sp.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/** Triggers a file download for an authenticated GET endpoint. */
export async function download(url: string, fallbackName: string) {
  const res = await fetch(`/api${url}`, { credentials: 'same-origin' });
  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try {
      msg = (await res.json()).error.message;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, 'DOWNLOAD', msg);
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') ?? '';
  const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? fallbackName;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const newIdempotencyKey = () =>
  (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^a-zA-Z0-9-]/g, '');
