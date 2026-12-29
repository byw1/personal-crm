import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openSqliteReadonly } from './client.js';
import { isEncryptedDatabase } from './database-key.js';
import { planDowngrade } from './downgrade.js';
import { TOO_OLD } from './encryption.js';
import { databasePath } from './paths.js';

/**
 * `node can-go-back.js <migrations folder of another version>` prints whether
 * that version can take over this database, as JSON. For crmctl, which has no
 * SQLite of its own.
 */
const migrations = process.argv[2] ?? '';
const journal = JSON.parse(readFileSync(join(migrations, 'meta', '_journal.json'), 'utf8')) as {
  entries: { when: number }[];
};

if (!existsSync(databasePath())) {
  console.log(JSON.stringify({ needed: false, possible: true, reason: null, loses: [] }));
} else if (
  isEncryptedDatabase(databasePath()) &&
  !existsSync(join(migrations, '..', 'src', 'database-key.ts')) &&
  !existsSync(join(migrations, '..', 'dist', 'database-key.js'))
) {
  // That release doesn't know encryption, so it couldn't even open the file.
  console.log(JSON.stringify({ needed: true, possible: false, reason: TOO_OLD, loses: [] }));
} else {
  const sqlite = openSqliteReadonly(databasePath());
  const plan = planDowngrade(sqlite, journal.entries.at(-1)?.when ?? 0);
  sqlite.close();
  console.log(
    JSON.stringify({
      needed: plan.steps.length > 0 || !plan.possible,
      possible: plan.possible,
      reason: plan.reason,
      loses: plan.loses,
    }),
  );
}
