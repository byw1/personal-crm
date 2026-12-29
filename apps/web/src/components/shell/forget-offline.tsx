'use client';

import { useEffect } from 'react';
import { forgetNames } from '@/lib/name-index';
import { forgetRecents } from '../commands/recents';

/**
 * On the sign-in screen: delete the pages saved for offline use, the names
 * ⌘K keeps and the Recent list, so signing out leaves nothing readable on this device.
 */
export function ForgetOfflineCopies() {
  useEffect(() => {
    navigator.serviceWorker?.controller?.postMessage({ type: 'forget' });
    void forgetNames();
    forgetRecents();
    if ('caches' in window) void caches.delete('pages-v1').catch(() => {});
  }, []);
  return null;
}
