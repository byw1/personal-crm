import { and, eq, isNull, people, type Database } from '@crm/db';

/**
 * Stand-in until the accounts work adds private people: everyone who isn't in
 * the trash may be shown to an API key.
 */
export function isVisiblePerson(db: Database, id: string): boolean {
  return !!db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.id, id), isNull(people.deletedAt)))
    .get();
}
