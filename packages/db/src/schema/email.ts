import { sqliteTable, text, index, uniqueIndex, primaryKey } from 'drizzle-orm/sqlite-core';
import { genId, instant, timestamps } from './_helpers.js';
import { people, touches } from './people.js';

/**
 * Emails with people in the CRM, read from the owner's mailbox over IMAP
 * (Settings → Email) or posted by the Mac app. Only messages that involve
 * someone here are kept, and only their headers, subject and a short snippet:
 * never the whole body. See apps/web/src/server/model/email.ts.
 */
export const emailMessages = sqliteTable(
  'email_messages',
  {
    id: text('id').primaryKey().$defaultFn(genId('em')),
    /** The RFC 5322 Message-ID without angle brackets, so one email is stored once. */
    messageId: text('message_id').notNull(),
    /** Messages in one conversation share this (Gmail's thread id, or the first Message-ID). */
    threadKey: text('thread_key').notNull(),
    /** `in`: someone wrote to you. `out`: you wrote. */
    direction: text('direction', { enum: ['in', 'out'] }).notNull(),
    fromEmail: text('from_email').notNull(),
    fromName: text('from_name'),
    subject: text('subject'),
    /** At most 200 characters of the new text, quoted replies dropped. */
    snippet: text('snippet'),
    sentAt: instant('sent_at').notNull(),
    /** The touch it was logged as (one per conversation per day). */
    touchId: text('touch_id').references(() => touches.id, { onDelete: 'set null' }),
    /** You marked an incoming email as needing no reply. */
    handledAt: instant('handled_at'),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('email_messages_message_id_idx').on(t.messageId),
    index('email_messages_thread_idx').on(t.threadKey, t.sentAt),
    index('email_messages_sent_idx').on(t.sentAt),
    // Every column that points at a touch or person needs an index: deleting one
    // makes SQLite look here for rows pointing at it, and without one it reads
    // the whole table each time. A test checks (packages/db/test/fast-writes.test.ts).
    index('email_messages_touch_idx').on(t.touchId),
  ],
);

/** Who in the CRM an email was from or to. */
export const emailPeople = sqliteTable(
  'email_people',
  {
    emailId: text('email_id')
      .notNull()
      .references(() => emailMessages.id, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['from', 'to', 'cc'] }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.emailId, t.personId] }),
    index('email_people_person_idx').on(t.personId),
  ],
);
