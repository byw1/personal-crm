/**
 * The public demo: the ordinary app, where every visitor gets their own
 * throwaway copy with sample people in it. Start it with
 * `CRM_DEMO=1` on the normal Docker image, or `pnpm demo` after a build.
 * How it works and how to host it: docs/demo.md.
 *
 * What keeps it safe to leave open to strangers:
 * - Databases are in memory, one per visitor, and expire (packages/db/src/demo.ts).
 * - Nothing here can call out: connections to anywhere but this server fail.
 * - Node's permission model (the flags in package.json and the Dockerfile)
 *   refuses writing files, reading outside the app and starting programs.
 * - Pages about the machine or outside accounts are switched off.
 */
import http from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.PORT ?? 3100);
const host = process.env.BIND_HOST ?? '0.0.0.0';

Object.assign(process.env, {
  NODE_ENV: 'production',
  CRM_DEMO: '1',
  CRM_DATABASE_PATH: ':memory:',
  APP_SECRET: randomBytes(32).toString('base64url'),
  NEXT_TELEMETRY_DISABLED: '1',
  // No background work: there is no database of its own to work on.
  CRM_NIGHTLY_BACKUPS: '0',
  CRM_NIGHTLY: '0',
  CRM_NOTIFICATIONS: '0',
  CRM_RULES: '0',
  CRM_EMAIL_SYNC: '0',
});
for (const key of ['CRM_LOCAL_TOKEN', 'APP_URL', 'ANTHROPIC_API_KEY']) delete process.env[key];

// ─── No way out ──────────────────────────────────────────────────────────────

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const to = typeof first === 'object' && first ? first : { port: args[0], host: args[1] };
  // Next.js sometimes hands a form post from one of its bundles to another over http.
  if (!to.path && Number(to.port) === port && LOOPBACK.has(to.host ?? 'localhost')) {
    return connect.apply(this, args);
  }
  process.nextTick(() => this.destroy(new Error('The demo can’t connect to anything.')));
  return this;
};
dgram.createSocket = () => {
  throw new Error('The demo can’t connect to anything.');
};

// ─── Start the app ───────────────────────────────────────────────────────────

const {
  DEMO_COOKIE,
  DEMO_HEADER,
  DemoBusyError,
  DemoSandboxes,
  demoRoute,
  demoTemplate,
  getDb,
  migrationsFolder,
  runWithDb,
  upgradeOpen,
} = await import('@crm/db');
const { default: next } = await import('next');

const template = await demoTemplate();
const boxes = new DemoSandboxes(template, { max: Number(process.env.CRM_DEMO_MAX) || undefined });
// Outside a sandbox (the front page, health) there is one empty database.
await upgradeOpen(getDb().$client, {
  migrationsFolder: migrationsFolder(),
  backupDir: null,
  log: () => {},
});

const app = next({ dev: false, dir: fileURLToPath(new URL('..', import.meta.url)), port });
await app.prepare();
const handle = app.getRequestHandler();

// ─── Limits ──────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
const MAX_BODY = 1024 * 1024;

/** At most `max` per window for each key. */
class Limit {
  hits = new Map();
  constructor(max, windowMs) {
    this.max = max;
    this.windowMs = windowMs;
  }
  allow(key) {
    const now = Date.now();
    const h = this.hits.get(key);
    if (!h || now - h.since > this.windowMs) {
      this.hits.set(key, { since: now, n: 1 });
      return true;
    }
    return ++h.n <= this.max;
  }
  sweep() {
    const now = Date.now();
    for (const [k, h] of this.hits) if (now - h.since > this.windowMs) this.hits.delete(k);
  }
}
const starts = new Limit(10, 10 * MINUTE);
const requests = new Limit(600, MINUTE);

setInterval(() => {
  boxes.sweep();
  starts.sweep();
  requests.sweep();
}, MINUTE).unref();

/** The visitor's address: the last hop is the only part of the list a proxy vouches for. */
const address = (req) =>
  req.headers['x-real-ip'] ||
  String(req.headers['x-forwarded-for'] ?? '')
    .split(',')
    .at(-1)
    .trim() ||
  req.socket.remoteAddress ||
  '';

const cookie = (req, name) =>
  (req.headers.cookie ?? '')
    .split(/;\s*/)
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);

const sameSite = (req) => {
  const site = req.headers['sec-fetch-site'];
  return !site || site === 'same-origin' || site === 'none';
};

function send(res, status, text = '', headers = {}) {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(text);
}
const go = (res, location) => send(res, 303, '', { location });

// ─── Requests ────────────────────────────────────────────────────────────────

const server = http.createServer((req, res) => {
  serve(req, res).catch((err) => {
    console.error('[demo]', err);
    if (!res.headersSent) send(res, 500, 'Something went wrong.');
    else res.destroy();
  });
});

async function serve(req, res) {
  let path;
  try {
    path = decodeURIComponent(new URL(`http://demo${req.url}`).pathname);
  } catch {
    return send(res, 400, 'Bad address.');
  }
  // One spelling per page, so `//settings/email` can't slip past the list.
  if (path !== '/' && /\/\/|\\|\/$|\/\.{1,2}(\/|$)/.test(path)) return go(res, '/demo');

  delete req.headers[DEMO_HEADER];
  delete req.headers.authorization;
  // Only a proxy in front may say these; Next.js trusts them for its own-origin check.
  delete req.headers['x-forwarded-host'];

  const from = address(req);
  if (!requests.allow(from)) return send(res, 429, 'Slow down a little, then reload.');

  const kind = demoRoute(path);
  if (kind !== 'public' || path === '/demo') {
    res.setHeader('x-robots-tag', path === '/demo' ? 'noarchive' : 'noindex');
  }
  const reading = req.method === 'GET' || req.method === 'HEAD';
  if (!reading) {
    if (req.method !== 'POST') return send(res, 405, 'Not here.');
    const size = Number(req.headers['content-length']);
    if (!Number.isFinite(size)) return send(res, 411, 'Say how long it is.');
    if (size > MAX_BODY) return send(res, 413, 'That’s too big for the demo.');
    if (!sameSite(req)) return send(res, 403, 'Not from another site.');
  }

  if (kind === 'public') return reading ? handle(req, res) : send(res, 405, 'Not here.');
  if (kind === 'front') return go(res, '/demo');
  if (kind === 'gone') {
    // 204 tells the browser's live-sync stream to stop asking.
    return path === '/api/live' ? send(res, 204) : send(res, 404, 'Not in the demo.');
  }

  if (kind === 'start') {
    if (reading) return go(res, '/demo');
    if (!starts.allow(from)) return go(res, '/demo?busy=1');
    const old = cookie(req, DEMO_COOKIE);
    let box;
    try {
      if (old) boxes.drop(old);
      box = boxes.create();
    } catch (err) {
      if (err instanceof DemoBusyError) return go(res, '/demo?busy=1');
      throw err;
    }
    req.headers[DEMO_HEADER] = box.id;
    // Next.js reads the raw list too.
    req.rawHeaders.push(DEMO_HEADER, box.id);
    return runWithDb(box.db, () => handle(req, res));
  }

  const box = boxes.use(cookie(req, DEMO_COOKIE));
  if (!box) {
    return reading && !path.startsWith('/api/')
      ? go(res, path === '/' ? '/demo' : '/demo?ended=1')
      : send(res, 401, 'This demo has ended. Reload to start another.');
  }
  if (kind === 'off') return go(res, '/not-in-demo');
  // Settings opens on this server's network addresses; start on a tab that works here.
  if (path === '/settings') return go(res, '/settings/loop');
  return runWithDb(box.db, () => handle(req, res));
}

server.requestTimeout = 30_000;
server.listen(port, host, () => {
  console.log(`[demo] ready on http://${host}:${port}, up to ${boxes.max} visitors at once`);
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
