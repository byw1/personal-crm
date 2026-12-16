'use client';

import { useEffect } from 'react';

/**
 * On the sign-in screen: delete the pages saved for offline use, so signing
 * out leaves nothing readable on this device.
 */
export function ForgetOfflineCopies() {
  useEffect(() => {
    navigator.serviceWorker?.controller?.postMessage({ type: 'forget' });
    if ('caches' in window) void caches.delete('pages-v1').catch(() => {});
  }, []);
  return null;
}
