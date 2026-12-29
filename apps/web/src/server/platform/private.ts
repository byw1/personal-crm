import { eq, people, sql, type Database, type SearchKind } from '@crm/db';

/**
 * Private people: hidden from everything that signs in with a key instead of
 * as you. That's the REST API, the MCP server, the browser extension,
 * webhooks, the capture key and Comms. The pages, notifications, the Mac app
 * and a paired iPhone still show them.
 *
 * Whatever involves a private person is hidden whole: a dinner they were at, a
 * note that mentions them. Leaving out only their name would still give away
 * what was written about them.
 *
 * Use these conditions in any query whose answer a key can read. Anything new
 * is checked by the "private people" tests in apps/web/test/private.test.ts,
 * which call every MCP tool and API route.
 */

/** For queries on `people`. */
export const visiblePerson = eq(people.private, false);

// Table names are spelled out: Drizzle can leave columns unqualified, which
// would make them ambiguous inside a subquery.
const touchHasPrivate = (touchId: string) =>
  `exists (select 1 from touch_people vtp join people vp on vp.id = vtp.person_id
     where vtp.touch_id = ${touchId} and vp.private = 1)`;
const personIsPrivate = (personId: string) =>
  `exists (select 1 from people vp where vp.id = ${personId} and vp.private = 1)`;

const TOUCH = `not ${touchHasPrivate('"touches"."id"')}`;
const NOTE = `not ${personIsPrivate('"notes"."person_id"')}
  and not ${touchHasPrivate('"notes"."touch_id"')}
  and not exists (select 1 from note_mentions vnm join people vp on vp.id = vnm.person_id
    where vnm.note_id = "notes"."id" and vp.private = 1)`;
const REMINDER = `not ${personIsPrivate('"reminders"."person_id"')}`;

/** For queries on `touches`: nobody private was part of it. */
export const visibleTouch = sql.raw(`(${TOUCH})`);
/** For queries on `notes`: not about, mentioning, or from a touch with someone private. */
export const visibleNote = sql.raw(`(${NOTE})`);
/** For queries on `reminders`. */
export const visibleReminder = sql.raw(`(${REMINDER})`);

const found = (db: Database, query: string, id: string) => !!db.$client.prepare(query).get(id);

/** False only for someone marked private; an unknown id counts as visible. */
export function isVisiblePerson(db: Database, id: string): boolean {
  return !found(db, 'select 1 from people where id = ? and private = 1', id);
}

export const isVisibleTouch = (db: Database, id: string) =>
  !found(db, `select 1 from touches where id = ? and not (${TOUCH})`, id);
export const isVisibleNote = (db: Database, id: string) =>
  !found(db, `select 1 from notes where id = ? and not (${NOTE})`, id);
export const isVisibleReminder = (db: Database, id: string) =>
  !found(db, `select 1 from reminders where id = ? and not (${REMINDER})`, id);

const unless = (table: string, visible: string) =>
  `not exists (select 1 from "${table}" where "${table}"."id" = d.ref_id and not (${visible}))`;

/**
 * For `searchIndex(db, q, { only: visibleSearch })`: every kind that can
 * involve someone private. A new kind of search result needs a line here,
 * which TypeScript asks for.
 */
export const visibleSearch: Record<SearchKind, string> = {
  person: `not ${personIsPrivate('d.ref_id')}`,
  company: '1',
  field: `not ${personIsPrivate('d.parent_id')}`,
  note: unless('notes', NOTE),
  touch: unless('touches', TOUCH),
  reminder: unless('reminders', REMINDER),
  email: `not exists (select 1 from email_people vep join people vp on vp.id = vep.person_id
    where vep.email_id = d.ref_id and vp.private = 1)`,
  point: `not ${personIsPrivate('d.parent_id')}`,
};

/** May a webhook or `GET /events` report this? */
export function isVisibleEvent(
  db: Database,
  e: { type: string; personId: string | null; subjectId: string | null },
): boolean {
  if (e.personId && !isVisiblePerson(db, e.personId)) return false;
  if (!e.subjectId) return true;
  if (e.type.startsWith('touch.')) return isVisibleTouch(db, e.subjectId);
  if (e.type.startsWith('note.')) return isVisibleNote(db, e.subjectId);
  if (e.type.startsWith('reminder.')) return isVisibleReminder(db, e.subjectId);
  return true;
}

/**
 * Mark someone private, or not. Webhook messages about them that haven't gone
 * out yet are dropped.
 */
export function setPersonPrivate(db: Database, id: string, isPrivate: boolean): void {
  db.transaction((tx) => {
    tx.update(people).set({ private: isPrivate }).where(eq(people.id, id)).run();
    if (isPrivate) {
      (tx as unknown as Database).run(
        sql`delete from webhook_deliveries where status = 'pending' and instr(payload, ${id}) > 0`,
      );
    }
  });
}

/** Everyone marked private, for the list in Settings → Integrations. */
export function privatePeople(db: Database) {
  return db
    .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
    .from(people)
    .where(sql`${people.private} = 1 and ${people.deletedAt} is null`)
    .orderBy(people.firstName, people.lastName)
    .all();
}
