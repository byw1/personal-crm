import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BRAND } from '@crm/brand';
import { upgradeDatabase, UpgradeError } from './upgrade.js';
import { APP_VERSION } from './version.js';
import { backupDir, databasePath } from './paths.js';
import { clearDowngradeConsent, downgradeAllowedTo } from './downgrade.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Did someone choose to run this version on a newer version's data? */
function allowDowngrade(): boolean | 'force' {
  const env = process.env.CRM_ALLOW_DOWNGRADE ?? '';
  if (/^force$/i.test(env)) return 'force';
  return /^(1|true|yes)$/i.test(env) || downgradeAllowedTo() === APP_VERSION;
}

/**
 * Bring the database up to this build. Runs before the app serves anything:
 * `pnpm start`, the Docker image's start command, and the Mac mini service.
 *
 * Exit codes: 0 ready; 1 the upgrade failed (and was rolled back);
 * 3 the database belongs to a newer release (see upgrade.ts).
 */
async function main() {
  // migrations folder ships next to the compiled output: dist/../migrations
  const migrationsFolder = join(__dirname, '..', 'migrations');
  const keep = Number.parseInt(process.env.CRM_BACKUP_KEEP ?? '', 10);
  const file = databasePath();

  console.log(`[migrate] ${BRAND.name} ${APP_VERSION}`);
  console.log(`[migrate] database: ${file}`);
  try {
    const result = await upgradeDatabase({
      databasePath: file,
      migrationsFolder,
      backupDir: /^(0|false|no|off)$/i.test(process.env.CRM_BACKUP_BEFORE_UPGRADE ?? '')
        ? null
        : backupDir(),
      keepBackups: Number.isFinite(keep) && keep > 0 ? keep : 5,
      allowDowngrade: allowDowngrade(),
    });
    if (result.status === 'database-newer') {
      console.error(`[migrate] ${result.message}`);
      process.exit(3);
    }
    if (result.status === 'downgraded') clearDowngradeConsent();
  } catch (err) {
    if (err instanceof UpgradeError) {
      console.error(`[migrate] ${err.message}`);
      process.exit(1);
    }
    throw err;
  }
}

main().catch((err) => {
  console.error('[migrate] fatal:', err);
  process.exit(1);
});
