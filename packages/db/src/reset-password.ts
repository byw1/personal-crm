/**
 * `node packages/db/dist/reset-password.js`: for a forgotten password, run on
 * the machine the CRM lives on. Prints a code that sets a new password on the
 * sign-in page's "Forgot your password?" screen for the next 15 minutes.
 * Nothing changes until the code is used.
 */
import { existsSync } from 'node:fs';
import { closeDb, getDb } from './client.js';
import { databasePath } from './paths.js';
import { createShortCode, ownerAccount } from './recovery.js';

if (!existsSync(databasePath())) {
  console.error(`No CRM database at ${databasePath()}. Set CRM_DATA_DIR to its folder.`);
  process.exit(1);
}
const db = getDb();
const owner = ownerAccount(db);
if (!owner) {
  console.error('There is no account yet. Open the CRM to create one.');
  closeDb();
  process.exit(1);
}
const code = createShortCode(db, owner.id, 'machine');
closeDb();
console.log(`
Code for ${owner.email}:

    ${code}

Open your CRM's sign-in page, choose "Forgot your password?" and enter it
with a new password. It works once, for 15 minutes.
`);
