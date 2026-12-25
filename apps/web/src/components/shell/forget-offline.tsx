'use client';

import { useEffect } from 'react';
import { clearAllDrafts } from '@/lib/drafts';
import { draftStore } from '../drafts';

/**
 * On the sign-in screen: delete the pages saved for offline use, so signing
 * out leaves nothing readable on this device. Unsaved drafts go too, but only
 * after pressing Sign out: a session that ran out mid-note keeps the note.
 */
export function ForgetOfflineCopies() {
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('bye')) clearAllDrafts(draftStore());
    navigator.serviceWorker?.controller?.postMessage({ type: 'forget' });
    if ('caches' in window) void caches.delete('pages-v1').catch(() => {});
  }, []);
  return null;
}
