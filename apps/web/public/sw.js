/*
 * Service worker. It does six things:
 *  - makes the app installable on phones and desktops;
 *  - caches Next's fingerprinted static files (/_next/static), which never change;
 *  - keeps a copy of each page you open (and the main screens, warmed in the
 *    background), so the CRM opens without a connection. Pages always come
 *    from the server first; the saved copy is used only when the server
 *    can't be reached or takes longer than a few seconds, and the page then
 *    says it's a saved copy and refreshes itself once the server is back;
 *  - shows /offline.html for a page that was never saved on this device;
 *  - shows push notifications (the morning digest, reminders, birthdays) and
 *    opens the right page when one is tapped. Their buttons (Done, Snooze,
 *    Text) carry a signed one-use token: Done and Snooze are posted to
 *    /api/notify/act without opening the app; Text opens the send screen.
 *    Nothing here ever sends a message.
 *  - catches what's shared from other Android apps (a contact, a page, some
 *    text), keeps it on the phone and opens /share, which reads it from there.
 * Saved pages and anything shared are deleted when you sign out.
 */
const VERSION = 'v3';
const STATIC = `static-${VERSION}`;
const PAGES = 'pages-v1';
const OFFLINE = '/offline.html';
/** The one thing shared last, until /share has dealt with it (components/share-inbox.tsx). */
const SHARED = 'shared-v1';
const SHARED_KEY = '/shared-latest';
const MAX_SHARED = 20 * 1024 * 1024;
/** Never saved: sign-in screens and API answers. */
const NO_SAVE = /^\/(api|login|setup|passkey-setup)(\/|$)/;
const MAX_PAGES = 300;
/** Waiting longer than this for the server shows the saved copy instead. */
const SLOW_MS = 5000;
/** A warmed page younger than this isn't fetched again. */
const WARM_FRESH_MS = 15 * 60 * 1000;
/** Headers a saved copy keeps (the security policy, not cookies). */
const KEEP_HEADERS = [
  'content-type',
  'content-security-policy',
  'x-frame-options',
  'x-content-type-options',
  'referrer-policy',
  'permissions-policy',
];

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
      .then((keys) =>
        Promise.all(
          keys.filter((k) => ![STATIC, PAGES, SHARED].includes(k)).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function pageKey(href) {
  const u = new URL(href);
  u.hash = '';
  u.searchParams.delete('_rsc');
  return u.href;
}

async function savePage(href, res) {
  if (!res || res.status !== 200 || res.redirected) return;
  const type = res.headers.get('content-type') || '';
  if (!type.includes('text/html')) return;
  const url = new URL(href);
  if (url.origin !== self.location.origin || NO_SAVE.test(url.pathname)) return;
  const body = await res.text();
  const headers = new Headers({ 'x-crm-saved-at': new Date().toISOString() });
  for (const h of KEEP_HEADERS) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  const cache = await caches.open(PAGES);
  await cache.put(pageKey(href), new Response(body, { headers }));
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PAGES))) await cache.delete(k);
}

/** The saved copy of a page, marked so the page can say it's a saved copy. */
async function savedCopy(href) {
  const hit = await (await caches.open(PAGES)).match(pageKey(href));
  if (!hit) return null;
  const at = (hit.headers.get('x-crm-saved-at') || '').replace(/[^0-9TZ:.\-]/g, '');
  const html = (await hit.text()).replace(
    /<head([^>]*)>/i,
    `<head$1><meta name="crm-saved-copy" content="${at}">`,
  );
  const headers = new Headers(hit.headers);
  headers.delete('x-crm-saved-at');
  return new Response(html, { headers });
}

async function navigate(event) {
  const req = event.request;
  const network = fetch(req).then((res) => {
    event.waitUntil(savePage(req.url, res.clone()).catch(() => {}));
    return res;
  });
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), SLOW_MS);
  });
  try {
    const first = await Promise.race([network, slow]);
    if (first && first.status < 500) return first;
    const copy = await savedCopy(req.url);
    if (copy) return copy;
    return first || (await network);
  } catch {
    return (await savedCopy(req.url)) || (await caches.match(OFFLINE));
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch and save pages in the background, so they open offline later. */
async function warm(urls) {
  const cache = await caches.open(PAGES);
  for (const u of urls) {
    const url = new URL(u, self.location.origin);
    if (url.origin !== self.location.origin || NO_SAVE.test(url.pathname)) continue;
    const hit = await cache.match(pageKey(url.href));
    const at = hit ? Date.parse(hit.headers.get('x-crm-saved-at') || '') : 0;
    if (at && Date.now() - at < WARM_FRESH_MS) continue;
    try {
      const res = await fetch(url.href, {
        credentials: 'same-origin',
        redirect: 'manual',
        headers: { accept: 'text/html' },
      });
      await savePage(url.href, res);
    } catch {
      return; // offline: try again another time
    }
  }
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'warm' && Array.isArray(data.urls)) {
    event.waitUntil(warm(data.urls.slice(0, 40)).catch(() => {}));
  } else if (data.type === 'forget') {
    event.waitUntil(Promise.all([caches.delete(PAGES), caches.delete(SHARED)]));
  }
});

/** Keep what was shared, then open /share. The address never carries the contents. */
async function keepShared(req) {
  let problem = '';
  try {
    const form = await req.formData();
    const text = (k) => String(form.get(k) || '').slice(0, 20000);
    const files = form.getAll('contacts').filter((f) => typeof f !== 'string');
    if (files.reduce((n, f) => n + f.size, 0) > MAX_SHARED) problem = '?problem=big';
    else {
      const contacts = (await Promise.all(files.map((f) => f.text()))).join('\n');
      const body = { title: text('title'), text: text('text'), url: text('url'), contacts };
      const cache = await caches.open(SHARED);
      await cache.put(SHARED_KEY, new Response(JSON.stringify(body)));
    }
  } catch {
    problem = '?problem=read';
  }
  return Response.redirect(`/share${problem}`, 303);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method === 'POST' && req.mode === 'navigate') {
    const to = new URL(req.url);
    if (to.origin === self.location.origin && to.pathname === '/api/share') {
      event.respondWith(keepShared(req));
    }
    return;
  }
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    if (NO_SAVE.test(url.pathname)) {
      event.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
    } else {
      event.respondWith(navigate(event));
    }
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
