'use client';

import { useEffect } from 'react';

/**
 * Registers /sw.js, which lets the app install to a phone's home screen and
 * shows a friendly page instead of a browser error when the Mac mini can't be
 * reached. Browsers only allow this over HTTPS (or on localhost).
 */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }, []);
  return null;
}
