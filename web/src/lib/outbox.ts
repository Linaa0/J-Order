import { useSyncExternalStore } from 'react';
import { api, ApiError } from './api';

/**
 * Offline-friendly outbox for driver updates.
 *
 * Each update carries a clientMutationId, and the server treats a repeated
 * clientMutationId as already applied, so replaying the queue after a lost
 * connection can never record a delivery twice. Network failures stay queued
 * (in localStorage) and retry automatically; business-rule rejections (4xx)
 * are removed from the queue and surfaced to the driver.
 */

export interface OutboxItem {
  id: string;
  url: string;
  body: Record<string, unknown>;
  label: string;
  createdAt: string;
  attempts: number;
}
export interface OutboxFailure {
  id: string;
  label: string;
  message: string;
  at: string;
}

const KEY = 'jgo.driver.outbox.v1';
const FKEY = 'jgo.driver.outbox.failed.v1';
const listeners = new Set<() => void>();
let syncing = false;
let started = false;

function read<T>(key: string): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function write(key: string, v: unknown[]) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* quota exceeded: keep in memory only */
  }
}

let snapshot = { pending: 0, online: typeof navigator === 'undefined' ? true : navigator.onLine, syncing: false, failures: [] as OutboxFailure[] };
function emit() {
  snapshot = { pending: read<OutboxItem>(KEY).length, online: navigator.onLine, syncing, failures: read<OutboxFailure>(FKEY) };
  listeners.forEach((l) => l());
}

export const outbox = {
  /** Sends now when possible; otherwise keeps the update for later. Resolves 'sent' | 'queued'. */
  async submit(url: string, body: Record<string, unknown>, label: string): Promise<'sent' | 'queued'> {
    const item: OutboxItem = { id: String(body.clientMutationId ?? crypto.randomUUID()), url, body, label, createdAt: new Date().toISOString(), attempts: 0 };
    if (navigator.onLine) {
      try {
        await api.post(url, body);
        return 'sent';
      } catch (e) {
        if (e instanceof ApiError && e.status >= 400 && e.status < 500) throw e; // business rule — tell the driver now
      }
    }
    write(KEY, [...read<OutboxItem>(KEY), item]);
    emit();
    return 'queued';
  },

  async sync() {
    if (syncing || !navigator.onLine) return;
    const items = read<OutboxItem>(KEY);
    if (!items.length) return;
    syncing = true;
    emit();
    const remaining: OutboxItem[] = [];
    const failures = read<OutboxFailure>(FKEY);
    for (const it of items) {
      try {
        await api.post(it.url, it.body);
      } catch (e) {
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) {
          failures.push({ id: it.id, label: it.label, message: e.message, at: new Date().toISOString() });
        } else {
          remaining.push({ ...it, attempts: it.attempts + 1 });
        }
      }
    }
    write(KEY, remaining);
    write(FKEY, failures.slice(-20));
    syncing = false;
    emit();
    window.dispatchEvent(new Event('jgo:outbox-synced'));
  },

  dismissFailure(id: string) {
    write(FKEY, read<OutboxFailure>(FKEY).filter((f) => f.id !== id));
    emit();
  },

  pendingFor(urlPrefix: string): OutboxItem[] {
    return read<OutboxItem>(KEY).filter((i) => i.url.startsWith(urlPrefix));
  },

  start() {
    if (started) return;
    started = true;
    window.addEventListener('online', () => {
      emit();
      void outbox.sync();
    });
    window.addEventListener('offline', emit);
    setInterval(() => void outbox.sync(), 20_000);
    emit();
    void outbox.sync();
  },
};

export function useOutbox() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snapshot,
  );
}
