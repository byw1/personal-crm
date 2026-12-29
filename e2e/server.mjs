// Start one app server on an empty database for the e2e suite.
// Usage: node e2e/server.mjs <name> <port>
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startGoogle } from './google-stand-in.mjs';

const [name = 'e2e', port = '3210'] = process.argv.slice(2);
const googlePort = Number(port) + 100;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(root, 'e2e', '.data', name);
rmSync(dataDir, { recursive: true, force: true });
mkdirSync(dataDir, { recursive: true });

const env = {
  ...process.env,
  CRM_DATA_DIR: dataDir,
  CRM_BACKUP_BEFORE_UPGRADE: 'off',
  // encryption.e2e.ts: keep the database key here, not in ~/.config.
  CRM_KEY_DIR: join(dataDir, 'keys'),
  PORT: port,
  BIND_HOST: '127.0.0.1',
  // The Mac app's API (/api/local/*), for email.e2e.ts and photos.e2e.ts.
  // Same value as LOCAL_TOKEN in helpers.ts.
  CRM_LOCAL_TOKEN: 'e2e-local-token-0123456789abcdefghijklmnop',
  CRM_EMAIL_SYNC: '0',
  // Google Contacts talks to a stand-in (import.e2e.ts).
  CRM_GOOGLE_SYNC: '0',
  CRM_GOOGLE_TEST_URL: `http://127.0.0.1:${googlePort}`,
  NODE_ENV: process.env.E2E_DEV ? 'development' : 'production',
  // Lets the tests play the Mac app on /api/local/* (e2e/helpers.ts LOCAL_TOKEN).
  CRM_LOCAL_TOKEN: 'e2e-local-token-0123456789abcdefghijklmnop',
};

const migrate = spawnSync('node', [join(root, 'packages/db/dist/migrate.js')], {
  env,
  stdio: 'inherit',
});
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

const child = spawn('pnpm', ['--filter', '@crm/web', process.env.E2E_DEV ? 'dev' : 'start'], {
  env,
  stdio: 'inherit',
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
startGoogle(googlePort);
