'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Starts loading a page the moment you show intent to open it: resting the
 * pointer on a link for a beat, touching it, or tabbing to it. By the time
 * the click lands (usually 100–300 ms later) the page is ready, so opening a
 * person or a list feels instant. Each link is fetched at most once every
 * 30 seconds, and never on a metered ("Save data") connection or offline.
 */

const HOVER_MS = 65;
const AGAIN_MS = 30_000;

export function IntentPrefetch() {
  const router = useRouter();
  useEffect(() => {
    const seen = new Map<string, number>();
    let hover: ReturnType<typeof setTimeout> | undefined;

    const target = (e: Event): string | null => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return null;
      if (a.dataset.noPrefetch !== undefined) return null;
      let url: URL;
      try {
        url = new URL(a.href);
      } catch {
        return null;
      }
      if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return null;
      const href = url.pathname + url.search;
      if (href === location.pathname + location.search) return null;
      return href;
    };

    const go = (href: string) => {
      const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
      if (conn?.saveData || navigator.onLine === false) return;
      const now = Date.now();
      if (now - (seen.get(href) ?? 0) < AGAIN_MS) return;
      seen.set(href, now);
      router.prefetch(href);
    };

    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const href = target(e);
      clearTimeout(hover);
      if (href) hover = setTimeout(() => go(href), HOVER_MS);
    };
    const onOut = () => clearTimeout(hover);
    const onTouch = (e: TouchEvent) => {
      const href = target(e);
      if (href) go(href);
    };
    const onFocus = (e: FocusEvent) => {
      const href = target(e);
      if (href) go(href);
    };

    document.addEventListener('pointerover', onOver, { passive: true });
    document.addEventListener('pointerout', onOut, { passive: true });
    document.addEventListener('touchstart', onTouch, { passive: true });
    document.addEventListener('focusin', onFocus);
    return () => {
      clearTimeout(hover);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('touchstart', onTouch);
      document.removeEventListener('focusin', onFocus);
    };
  }, [router]);
  return null;
}
