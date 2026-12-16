'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FlushResult } from '@/lib/outbox';
import { outbox, usePendingOps } from './outbox';
import { useToast } from './toast';

/**
 * Keeps every screen current and usable without a connection:
 *
 * - **Live sync.** Listens on `/api/live` and refreshes the open screen when
 *   anything changes, on this device or another. A refresh waits while you're
 *   typing, and a hidden tab catches up when you come back to it.
 * - **Offline.** Notices when the server can't be reached, says so in a
 *   small pill, sends taps saved in the outbox once it's back, and replaces a
 *   saved copy of the page with the live one.
 * - **Ready for later.** Asks the service worker to save the main screens and
 *   the people linked from this one, so they open offline too.
 */

const HEALTH_TIMEOUT_MS = 5000;
const FLUSH_EVERY_MS = 15_000;
const REFRESH_DEBOUNCE_MS = 300;
const WARM_DELAY_MS = 2500;
/** Main screens saved for offline use. */
const CORE_PAGES = ['/', '/people', '/review', '/companies', '/lists', '/circles', '/insights'];
const LINKED_PEOPLE = 24;

async function serverReachable(): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch('/api/health', { cache: 'no-store', signal: ctl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

function isEditing(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName !== 'INPUT') return false;
  const type = (el as HTMLInputElement).type;
  return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color'].includes(type);
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function timeLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function Connection() {
  const router = useRouter();
  const path = usePathname();
  const toast = useToast();
  const pending = usePendingOps();
  const [offline, setOffline] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [synced, setSynced] = useState<number | null>(null);
  const refreshSoon = useRef<() => void>(() => {});
  const offlineRef = useRef(false);

  // ── Refreshing the open screen ──────────────────────────────────────────────
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let waiting = false;
    const go = () => {
      if (document.hidden || isEditing()) {
        waiting = true;
        return;
      }
      waiting = false;
      router.refresh();
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(go, REFRESH_DEBOUNCE_MS);
    };
    const wake = () => {
      if (waiting) schedule();
    };
    refreshSoon.current = schedule;
    document.addEventListener('visibilitychange', wake);
    document.addEventListener('focusout', wake);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('focusout', wake);
    };
  }, [router]);

  // ── Sending saved taps ──────────────────────────────────────────────────────
  const report = useCallback(
    (r: FlushResult) => {
      if (r.sent > 0) {
        setSynced(r.sent);
        refreshSoon.current();
      }
      for (const { op, error } of r.refused) {
        toast.show({ message: `Couldn’t sync “${op.label}”: ${error}` });
      }
      if (r.refused.length) refreshSoon.current();
    },
    [toast],
  );

  const flush = useCallback(async () => {
    if (offlineRef.current || outbox().pending().length === 0) return;
    report(await outbox().flush());
  }, [report]);

  useEffect(() => {
    if (synced === null) return;
    const t = setTimeout(() => setSynced(null), 3000);
    return () => clearTimeout(t);
  }, [synced]);

  // ── Online / offline ────────────────────────────────────────────────────────
  const markOnline = useCallback(() => {
    const was = offlineRef.current;
    offlineRef.current = false;
    setOffline(false);
    const meta = document.querySelector('meta[name="crm-saved-copy"]');
    if (meta) {
      // This page came from the saved copy: swap in the live one.
      meta.remove();
      setSavedAt(null);
      refreshSoon.current();
    } else if (was) {
      refreshSoon.current();
    }
    void flush();
  }, [flush]);

  const markOffline = useCallback(() => {
    offlineRef.current = true;
    setOffline(true);
  }, []);

  const check = useCallback(async () => {
    if (await serverReachable()) markOnline();
    else markOffline();
  }, [markOnline, markOffline]);

  useEffect(() => {
    const meta = document.querySelector('meta[name="crm-saved-copy"]');
    if (meta) {
      setSavedAt(meta.getAttribute('content') || '');
      void check();
    } else {
      void flush();
    }
    const goneOffline = () => markOffline();
    const backOnline = () => void check();
    window.addEventListener('offline', goneOffline);
    window.addEventListener('online', backOnline);
    return () => {
      window.removeEventListener('offline', goneOffline);
      window.removeEventListener('online', backOnline);
    };
  }, [check, flush, markOffline]);

  // While offline, look for the server every few seconds.
  useEffect(() => {
    if (!offline) return;
    const t = setInterval(() => void check(), 8000);
    return () => clearInterval(t);
  }, [offline, check]);

  // While taps wait, keep trying to send them.
  useEffect(() => {
    if (pending.length === 0) return;
    const t = setInterval(() => void flush(), FLUSH_EVERY_MS);
    return () => clearInterval(t);
  }, [pending.length, flush]);

  // ── Live stream ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    let es: EventSource | null = null;
    let dropped = false;
    const open = () => {
      if (es || document.hidden) return;
      es = new EventSource('/api/live');
      es.addEventListener('change', () => refreshSoon.current());
      es.onopen = () => {
        if (dropped) {
          dropped = false;
          markOnline();
        }
      };
      es.onerror = () => {
        if (!es) return;
        if (es.readyState === EventSource.CLOSED) {
          // Refused (signed out): don't hammer the server.
          es = null;
          return;
        }
        if (!dropped) {
          dropped = true;
          void check();
        }
      };
    };
    const close = () => {
      es?.close();
      es = null;
    };
    // Hidden tabs let go of their stream (browsers allow only a few per
    // server over plain HTTP) and catch up when shown again.
    const onVisibility = () => {
      if (document.hidden) {
        close();
      } else {
        open();
        refreshSoon.current();
        void flush();
      }
    };
    open();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      close();
    };
  }, [check, flush, markOnline]);

  // ── Saving pages for offline use ────────────────────────────────────────────
  useEffect(() => {
    if (offline || !('serviceWorker' in navigator)) return;
    const t = setTimeout(() => {
      const sw = navigator.serviceWorker.controller;
      if (!sw) return;
      const linked = Array.from(
        document.querySelectorAll<HTMLAnchorElement>('main a[href^="/people/per_"]'),
        (a) => new URL(a.href).pathname,
      );
      const urls = [...new Set([...CORE_PAGES, path, ...linked.slice(0, LINKED_PEOPLE)])];
      sw.postMessage({ type: 'warm', urls });
    }, WARM_DELAY_MS);
    return () => clearTimeout(t);
  }, [path, offline]);

  // ── The pill ────────────────────────────────────────────────────────────────
  let text: string | null = null;
  if (offline) {
    text = 'Offline';
    if (savedAt) text += ` · saved ${timeLabel(savedAt)}`.trimEnd();
    text += pending.length
      ? ` · ${plural(pending.length, 'change')} will sync`
      : ' · changes will sync later';
  } else if (pending.length) {
    text = `Syncing ${plural(pending.length, 'change')}…`;
  } else if (savedAt) {
    text = 'Updating…';
  } else if (synced) {
    text = `Synced ${plural(synced, 'change')}`;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-4 md:bottom-4"
    >
      {text ? (
        <span
          data-testid="connection-pill"
          className={`rounded-full px-3 py-1.5 text-xs font-medium shadow-lg ${
            offline
              ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
              : 'bg-white text-neutral-700 ring-1 ring-neutral-200 dark:bg-neutral-900 dark:text-neutral-200 dark:ring-neutral-700'
          }`}
        >
          {offline ? (
            <span
              aria-hidden="true"
              className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-400 align-middle"
            />
          ) : null}
          {text}
        </span>
      ) : null}
    </div>
  );
}
