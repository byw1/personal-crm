import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const dev = process.env.NODE_ENV !== 'production';

/**
 * Sent with every response. The CSP still allows inline scripts and styles
 * (Next.js streams its page data inline, and the theme script runs before
 * paint); what it rules out is loading anything from other sites, plugins,
 * <base> tricks, posting forms elsewhere and being framed by another page.
 * HSTS only takes effect over https (Tailscale), where browsers honour it.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
];

/**
 * Files people attached. They open on their own (never inside a page), and
 * only as pictures or PDFs; nothing in one may run. A plain list, because
 * `default-src` or `object-src` here stops the browser's own PDF viewer.
 */
const fileCsp = "script-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // No `output: 'standalone'`: the Docker image ships the whole workspace and
  // starts with `next start`, like Comms. Trace from the monorepo root so
  // workspace packages resolve.
  outputFileTracingRoot: path.join(__dirname, '../../'),
  eslint: { ignoreDuringBuilds: true },
  // The database package and its native SQLite driver load from node_modules
  // at runtime instead of being bundled (bundling breaks the native binding).
  serverExternalPackages: [
    'better-sqlite3',
    '@crm/db',
    'web-push',
    'nodemailer',
    'imapflow',
    'mailparser',
  ],
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      {
        source: '/api/files/:path*',
        headers: [{ key: 'Content-Security-Policy', value: fileCsp }],
      },
    ];
  },
  experimental: {
    // Pages you've just seen, or that were loaded ahead when you hovered or
    // touched a link, open from memory instead of waiting on the server. Live
    // sync and every save clear this, so it never shows stale data for long.
    staleTimes: { dynamic: 30, static: 60 },
    // Contact imports post a whole address book (parsed in the browser, so
    // photos are already dropped) in one server action.
    serverActions: { bodySizeLimit: '25mb' },
  },
};

export default nextConfig;
