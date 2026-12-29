import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { backupTo } from './backup.js';
import { closeDb, openSqlite } from './client.js';
import { convertCopy } from './convert.js';
import {
  isEncryptedDatabase,
  keyFromEnvironment,
  newRecoveryKey,
  parseRecoveryKey,
  storeKey,
} from './database-key.js';
import { forgetKnownKey, keyFor, keyOpens } from './driver.js';
import {
  currentRecoveryKey,
  decryptDatabase,
  encryptDatabase,
  encryptionStatus,
  lockOlderBackups,
} from './encryption.js';
import { databasePath } from './paths.js';

/**
 * Database encryption without the web app. Stop the CRM before `encrypt`,
 * `decrypt` or `export`.
 *
 *   node packages/db/dist/encryption-cli.js status
 *   node packages/db/dist/encryption-cli.js encrypt         prints the recovery key
 *   node packages/db/dist/encryption-cli.js decrypt
 *   node packages/db/dist/encryption-cli.js unlock          asks for the key, saves it here
 *   node packages/db/dist/encryption-cli.js show-key
 *   node packages/db/dist/encryption-cli.js export <file>   a plain copy, for other tools
 */
const path = databasePath();
const [command = 'status', arg] = process.argv.slice(2);

/** From a pipe or the terminal, never from the arguments, which other users can see. */
async function askKey(): Promise<string> {
  process.stderr.write('Recovery key: ');
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    rl.close();
    return line;
  }
  return '';
}

async function main() {
  if (!existsSync(path)) throw new Error(`There’s no database at ${path}.`);
  switch (command) {
    case 'status': {
      const s = isEncryptedDatabase(path) ? encryptionStatus(path) : { on: false, place: null };
      console.log(JSON.stringify({ encrypted: s.on, key: s.place, database: path }));
      return;
    }
    case 'encrypt': {
      const given = keyFromEnvironment();
      const key = given ?? newRecoveryKey();
      if (!given) {
        // Before anything changes, so it's on screen whatever happens next.
        console.log(`Recovery key: ${key}`);
        console.log(
          'Write it down or save it in a password manager. Nobody can recover it for you.',
        );
      }
      const { place } = await encryptDatabase(key);
      const { locked, failed } = await lockOlderBackups();
      console.log(
        `Encrypted. This machine keeps its key in: ${place}. Older backups locked: ${locked}.`,
      );
      for (const f of failed) console.error(`Not locked: ${f.name}: ${f.error}`);
      return;
    }
    case 'decrypt':
      await decryptDatabase();
      console.log('The database isn’t encrypted any more.');
      return;
    case 'unlock': {
      const key = parseRecoveryKey(await askKey());
      if (!key) throw new Error('A recovery key is eight groups of four letters and digits.');
      if (!keyOpens(path, key)) throw new Error('That key doesn’t open this database.');
      const place = storeKey(path, key);
      forgetKnownKey(path);
      console.log(`Unlocked. This machine keeps the key in: ${place}.`);
      return;
    }
    case 'show-key':
      console.log(currentRecoveryKey(path) ?? 'The database isn’t encrypted.');
      return;
    case 'export': {
      if (!arg) throw new Error('Where to? encryption-cli.js export <file>');
      if (existsSync(arg)) throw new Error(`${arg} already exists.`);
      const key = keyFor(path);
      const sqlite = openSqlite(path);
      try {
        if (!key) await backupTo(sqlite, arg);
        else {
          sqlite.pragma('wal_checkpoint(TRUNCATE)');
          copyFileSync(path, arg);
          convertCopy(arg, key.recoveryKey, null);
        }
      } catch (err) {
        rmSync(arg, { force: true });
        throw err;
      } finally {
        sqlite.close();
      }
      console.log(`A plain copy is at ${arg}. Anyone who has it can read it.`);
      return;
    }
    default:
      throw new Error('Use status, encrypt, decrypt, unlock, show-key or export <file>.');
  }
}

main()
  .catch((err: Error) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(closeDb);
