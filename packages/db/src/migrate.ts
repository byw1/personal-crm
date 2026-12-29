import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BRAND } from '@crm/brand';
import { upgradeDatabase, UpgradeError } from './upgrade.js';
import { APP_VERSION } from './version.js';
import { backupDir, databasePath } from './paths.js';
import { canStoreKey } from './database-key.js';
import { DatabaseLockedError, keyFor } from './driver.js';
import { clearScratchFiles } from './encryption.js';
import { askForKey } from './unlock-page.js';
import { clearDowngradeConsent, downgradeAllowedTo } from './downgrade.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Did someone choose to run this version on a newer version's data? */
function allowDowngrade(): boolean | 'force' {
  const env = process.env.CRM_ALLOW_DOWNGRADE ?? '';
  if (/^force$/i.test(env)) return 'force';
  return /^(1|true|yes)$/i.test(env) || downgradeAllowedTo() === APP_VERSION;
}

/** Make sure an encrypted database can be opened, asking for the key if need be. */
async function unlockFirst(file: string): Promise<void> {
  try {
    keyFor(file);
  } catch (err) {
    if (!(err instanceof DatabaseLockedError)) throw err;
    console.error(`[migrate] ${err.message}`);
    if (!canStoreKey()) {
      console.error('[migrate] Set CRM_DATABASE_KEY to the recovery key, then start again.');
      process.exit(4);
    }
    if (process.env.CRM_UNLOCK_PAGE === '0') {
      console.error('[migrate] Unlock it with: node packages/db/dist/encryption-cli.js unlock');
      process.exit(4);
    }
    await askForKey(file);
  }
}

/**
 * Bring the database up to this build. Runs before the app serves anything:
 * `pnpm start`, the Docker image's start command, and the Mac mini service.
 *
 * Exit codes: 0 ready; 1 the upgrade failed (and was rolled back);
 * 3 the database belongs to a newer release (see upgrade.ts); 4 the database
 * is encrypted and its key isn't here.
 */
async function main() {
  // migrations folder ships next to the compiled output: dist/../migrations
  const migrationsFolder = join(__dirname, '..', 'migrations');
  const keep = Number.parseInt(process.env.CRM_BACKUP_KEEP ?? '', 10);
  const file = databasePath();

  console.log(`[migrate] ${BRAND.name} ${APP_VERSION}`);
  console.log(`[migrate] database: ${file}`);
  clearScratchFiles(file);
  try {
    await unlockFirst(file);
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
