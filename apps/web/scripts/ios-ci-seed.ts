/**
 * CI only: fill the database at CRM_DATA_DIR with the sample workspace (plus
 * some family, for Siri answers), pair a device, and write its token to
 * $CRM_TOKEN_FILE. The simulator run then launches the app with that token.
 *
 *   CRM_DATA_DIR=… CRM_TOKEN_FILE=… npx vitest run --config apps/web/scripts/vitest.ios-ci.config.ts
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { createDb, databasePath, openSqlite } from '@crm/db';
import * as m from '../src/server/model/mutations';
import { pairDevice } from '../src/server/model/mobile';
import { loadSampleWorkspace } from '../src/server/model/sample';

it('prepares the CI server', () => {
  const out = process.env.CRM_TOKEN_FILE;
  if (!out || !process.env.CRM_DATA_DIR) throw new Error('Set CRM_DATA_DIR and CRM_TOKEN_FILE.');
  const db = createDb(openSqlite(databasePath()));
  loadSampleWorkspace(db);
  const tom = m.createPerson(db, {
    firstName: 'Tom',
    lastName: 'Okafor',
    company: 'Figma',
    title: 'Engineer',
  });
  m.addRelationship(db, tom, { kind: 'child', relatedName: 'Mia', label: 'Daughter' });
  m.addRelationship(db, tom, { kind: 'child', relatedName: 'Leo', label: 'Son' });
  m.addRelationship(db, tom, { kind: 'spouse', relatedName: 'Priya' });
  m.updatePerson(db, tom, { cadenceDays: 14, starred: true });
  m.logTouch(db, {
    personIds: [tom],
    kind: 'call',
    body: 'Mia started kindergarten',
    occurredAt: new Date(Date.now() - 20 * 864e5),
  });
  m.addTalkingPoint(db, tom, 'How is Mia finding school?');
  const { token } = pairDevice(db, 'CI simulator');
  writeFileSync(out, token);
});
