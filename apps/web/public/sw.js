/*
 * Service worker. Kept small on purpose: the CRM's data lives on your own
 * server and should always be fresh, so pages are never served from a cache.
 * It does four things:
 *  - makes the app installable on phones and desktops;
 *  - caches Next's fingerprinted static files (/_next/static), which never change;
 *  - shows /offline.html when the server can't be reached;
 *  - shows push notifications (the morning digest, reminders, birthdays) and
 *    opens the right page when one is tapped. Their buttons (Done, Snooze,
 *    Text) carry a signed one-use token: Done and Snooze are posted to
 *    /api/notify/act without opening the app; Text opens the send screen.
 *    Nothing here ever sends a message.
 */
const VERSION = 'v2';
const STATIC = `static-${VERSION}`;
const OFFLINE = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC)
      .then((c) => c.addAll([OFFLINE, '/icons/192.png']))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== STATIC).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
    return;
  }
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(STATIC).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Reminder';
  const actions = Array.isArray(data.actions) ? data.actions.slice(0, 3) : [];
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag,
      icon: '/icons/192.png',
      badge: '/icons/192.png',
      actions: actions.map((a) => ({ action: a.action, title: a.title })),
      data: { url: data.url || '/', actions },
    }),
  );
});

/** Open (or focus) the app at `path`. */
function openApp(path) {
  const url = new URL(path || '/', self.location.origin).href;
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
        return c.focus().then((w) => (w && 'navigate' in w ? w.navigate(url) : w));
      }
    }
    return self.clients.openWindow(url);
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const button =
    event.action && Array.isArray(data.actions)
      ? data.actions.find((a) => a.action === event.action)
      : null;
  if (!button) {
    event.waitUntil(openApp(data.url || '/'));
    return;
  }
  // Done / Snooze happen in the background; Text (and any failure) opens the app.
  event.waitUntil(
    fetch('/api/notify/act', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: button.token }),
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((r) => {
        if (r.url) return openApp(r.url);
        if (!r.ok) return openApp(data.url || '/');
        return self.registration.showNotification(r.message || 'Done', {
          tag: `${event.notification.tag || 'act'}-done`,
          icon: '/icons/192.png',
          badge: '/icons/192.png',
          silent: true,
          data: { url: data.url || '/' },
        });
      })
      .catch(() => openApp(data.url || '/')),
  );
});
