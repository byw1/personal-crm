import { customAlphabet } from 'nanoid';
import { sql } from 'drizzle-orm';
import { integer } from 'drizzle-orm/sqlite-core';

// URL-safe, lowercase + digits: readable in logs and URLs.
const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
const nano = customAlphabet(alphabet, 20);

/** A prefixed unique id, e.g. `per_8h2k…`. Prefixes make ids self-describing. */
export const genId = (prefix: string) => () => `${prefix}_${nano()}`;

/** The current time in epoch milliseconds, as a SQL default for raw inserts. */
export const nowMs = sql`(cast(unixepoch('subsec') * 1000 as integer))`;

/** A point in time, stored as epoch milliseconds, read as a `Date`. */
export const instant = (name: string) => integer(name, { mode: 'timestamp_ms' });

/** Shared created/updated timestamp columns. */
export const timestamps = {
  createdAt: instant('created_at')
    .notNull()
    .default(nowMs)
    .$defaultFn(() => new Date()),
  updatedAt: instant('updated_at')
    .notNull()
    .default(nowMs)
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),
};
