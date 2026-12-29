# Data model

The whole CRM is one SQLite file (`crm.sqlite` in the data folder). Tables
are defined in `packages/db/src/schema/` and created by the migrations in
`packages/db/migrations/`. This page is the map for anyone building on them.

## Conventions

- **Ids** are prefixed strings: `per_…` people, `co_…` companies, `note_…`,
  `tch_…` touches, `rem_…` reminders, `cir_…` circles, `tag_…`, `dat_…` dates.
- **Instants** (`*_at`) are epoch milliseconds, read as `Date` in code.
- **Calendar days** (`met_on`, `due_on`, `started_on`) are text: `YYYY-MM-DD`,
  or `YYYY-MM` / `YYYY` where a partial date makes sense. They never shift
  with a time zone.
- **Archive and trash**: `archived_at` hides a record from lists but keeps it;
  `deleted_at` puts it in the trash, restorable until emptied. Lists filter
  both. Hard deletes cascade to everything that hangs off the record.

## Tables

| Table                                 | What it holds                                                                                                                                                                                                                                                                             |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `people`                              | Name, nickname, summary, how you met (`how_we_met`, `met_on`, `introduced_by_id`), where they live (`city`, `region`, `country`, `time_zone`, `latitude`, `longitude`), circle and cadence, `last_touch_at`, `snoozed_until`, `starred`, `source`                                         |
| `contact_methods`                     | Emails, phones, links, addresses; `normalized` for lookups and duplicate finding                                                                                                                                                                                                          |
| `companies`, `positions`              | Companies and who works there; `ended_on` null means current                                                                                                                                                                                                                              |
| `circles`                             | Inner circle (14 days), Close (30), Network (90), Acquaintances (none), seeded by the migration                                                                                                                                                                                           |
| `touches`, `touch_people`             | Each time you were in touch (call, text, meet…), with everyone who was there                                                                                                                                                                                                              |
| `notes`, `note_mentions`              | Markdown notes about a person or company; every `@[Name](per_…)` in the body is a mention row                                                                                                                                                                                             |
| `talking_points`                      | "Talk about next time", ticked off (`done_at`, `touch_id`) when you log a touch                                                                                                                                                                                                           |
| `reminders`                           | To-dos by day, with `repeat` and `snoozed_until`                                                                                                                                                                                                                                          |
| `important_dates`                     | Birthdays, anniversaries, other yearly dates; year optional; `remind_days_before` (null = none)                                                                                                                                                                                           |
| `relationships`                       | "B is A's partner/child/…": stored once, read from both sides; `related_name` when B isn't in the CRM                                                                                                                                                                                     |
| `tags`, `person_tags`, `company_tags` | Tags, case-insensitively unique                                                                                                                                                                                                                                                           |
| `custom_fields`, `custom_values`      | Details you add yourself ("Diet"), and what each person has. Values are text in one shape per kind (`parseFieldValue` in `@crm/core`): numbers plain, dates `YYYY-MM-DD`, yes/no `yes`/`no`. Write them with `setFieldValue(s)` in `model/fields.ts`                                      |
| `files`, `file_data`                  | Files and photos on a person or a note (exactly one of the two). `files` has the name, kind and size; the bytes and the small picture are in `file_data`, read only by `readFile`/`readThumb` in `model/files.ts`. They live in the database so backup, restore and encryption cover them |
| `jobs`                                | Background work queue (see `packages/db/src/jobs.ts`)                                                                                                                                                                                                                                     |
| `search_index`, `search_fts`          | One row per searchable record, and the FTS5 index over it, both kept current by triggers                                                                                                                                                                                                  |
| `app_settings`, `users`, `sessions`   | Settings, the owner account, sign-ins (`remember`: 90 days sliding)                                                                                                                                                                                                                       |
| `external_links`                      | Which Apple Contacts card is which person (`source`, `external_id`); a null `person_id` means "don't bring this card in"                                                                                                                                                                  |
| `sync_suggestions`                    | The review queue on /suggestions: people to add, details to fill in, meetings to log. See "Contacts and calendar sync" below                                                                                                                                                              |
| `open_loops`                          | Promises found in notes and touch logs ("I'll send her the deck"), open until turned into a reminder, done or dismissed. `key` (source id + task) keeps a rescan from adding one twice. See "The smarter daily loop" below                                                                |
| `email_messages`, `email_people`      | Emails with people here (headers, subject, a 200-character snippet; never the body) and who each was from or to. See "Email and the job-change radar" below                                                                                                                               |
| `passkeys`, `auth_challenges`         | Face ID / Touch ID passkeys, each bound to the host name it was made on (`rp_id`); one-time WebAuthn challenges. See docs/passkeys.md                                                                                                                                                     |

## Rules the code keeps

These live in `apps/web/src/server/model/mutations.ts`. Use those functions
rather than writing the tables directly, so derived data stays right:

- **Last touch.** `logTouch` and `deleteTouch` recompute `people.last_touch_at`
  for everyone involved. Cadence health is computed from it
  (`touchHealth` in `@crm/core`), counting from `created_at` for someone with
  no touches yet.
- **Mentions.** `createNote` and `updateNote` rewrite `note_mentions` from the
  body. A note shows on its subject's timeline and on the timeline of
  everyone it mentions.
- **Import.** `importContacts` creates people or fills in ones you have
  (only details they lack; a repeat import adds nothing). The preview that
  decides which is `planImportContacts` in `model/imports.ts`; files are
  parsed by `parseContactsFile` in `@crm/core` (vCard, Google, LinkedIn,
  any CSV). Matching uses `contactKeys`: lowercase email, last 10 phone
  digits, bare profile URL.
- **Merge.** `mergePeople` moves everything from one person to another
  (details, jobs, dates, notes, touches, talking points, reminders, tags,
  relationships, introductions), rewrites `@mentions` of the dropped
  person, recomputes last touch, then hard-deletes the dropped row. "Not a
  duplicate" pairs live in `app_settings` (`duplicates.dismissed`).
- **Bulk edit.** `bulkEditPeople` applies one change to many people in one
  transaction.
- **Capture key.** The iOS Shortcut's key is stored hashed in
  `app_settings` (`capture.keyHash`); see `server/capture.ts`.
- **Search.** Triggers keep one `search_index` row per person (with emails,
  phones, city and employer), company, note, touch with a body, reminder,
  email and talking point, and `search_fts` over it. Query it with
  `searchIndex()` from `@crm/db` (`search.ts`): it tries the words as typed,
  then nicknames ("bob" finds Robert), then a name plus a topic
  ("sarah pricing"), and typos only when nothing else matches. Each hit's
  `match` says which. Pass `exact: true` where a guess would do harm, and never
  write to a person found by a `nickname` or `typo` match without asking.
- **Making something else searchable.** Add triggers that keep its
  `search_index` row (`kind`, `ref_id`, `parent_id` for the person or company,
  `title`, `body`), and its kind to `SEARCH_KINDS` and `SOURCES` in `search.ts`,
  `searchEverything()` in the web app's `server/model/search.ts`, `HIT_GROUP` in
  the palette and `GROUPS` on `/search`. Don't drop or change the triggers from
  0002: an undo can't put a trigger back.
- **Names and typos** are in `packages/db/src/names.ts`, shared with the browser
  as `@crm/db/names`.

## Adding to the schema

Edit `packages/db/src/schema`, run `pnpm db:generate`, bump
`EXPECTED_MIGRATION_COUNT` in `packages/db/src/migrations-meta.ts`, and add a
line here. Never edit a migration that has shipped. For SQL Drizzle can't
express (triggers, FTS), use `pnpm --filter @crm/db exec drizzle-kit generate --custom --name <name>`.

## The daily loop

No new tables. Today, the weekly review and quick capture read and write
the columns above:

- **Who's due** (`duePeople` in `apps/web/src/server/model/today.ts`):
  everyone not archived whose effective cadence (person's own, else their
  circle's) has run out since `last_touch_at`, unless `snoozed_until` is
  later. Changing a circle's cadence on `/circles` moves everyone in it.
- **Snoozes** set `people.snoozed_until` to the start of a day, or
  `reminders.snoozed_until` to the day itself. Presets ("next week" is the
  coming Monday) are `snoozePresets` in `@crm/core`.
- **Reminders** due on Today are open ones whose `due_on` (or later snooze)
  is today or past. Ticking a repeating one marks it done and adds the next
  occurrence as a new row (`completeReminder`).
- **Quick capture** (`@crm/core` `parseCapture`, then
  `server/model/capture.ts`) finds people by first name (and last name or
  company when given), adds anyone new with `source = 'capture'`, then logs a
  touch if the line says how you were in touch, or saves a note.
- **Weekly review** stores when it was last finished in `app_settings`
  under `review.last_finished_at`.

## The smarter daily loop

Settings live in app_settings `loop.settings` (`server/model/loop-settings.ts`);
Settings → Daily loop edits them. Pure logic is in `@crm/core` (`loops.ts`,
`load.ts`, `cadence-fit.ts`, `act.ts`, `tidy.ts`, `meaning.ts`).

- **Open loops** (`server/model/loops.ts`): `scanOpenLoops` reads notes and
  touches changed since `loops.scanned_at` (first run: last 30 days) with
  the text rules; Today and a person's page call it on load, and it runs
  nightly. Claude can add ones the rules miss (`add_open_loop`).
  "Remind me" adds a reminder; Undo deletes it and reopens the loop.
- **Even out the load** (`server/model/load.ts`): plans who's due in the
  next 14 days into about `perDay` a day, most overdue first, and snoozes
  the rest to their new day. Only ever postpones. Undo restores snoozes.
- **Cadences that fit** (`server/model/cadence-fit.ts`): 4+ touches in two
  years; median of the latest 8 gaps, snapped to familiar steps; suggested
  when it differs from the effective cadence by 30%+. Applying sets the
  person's own cadence. Dismissed ones live in `cadence.dismissed`.
- **⌘K commands** (`server/model/act.ts`): "snooze all Network till
  January", "tag everyone at Stripe fintech", "move everyone in Austin to
  Close", "set cadence for Inner circle to 2 weeks", star, archive, wake.
  The palette previews with a count; running snapshots everyone for Undo.
- **Nightly pass** (`server/model/nightly.ts`, run after 3 a.m. by
  `server/ops/nightly-runner.ts`; `CRM_NIGHTLY=0` turns it off): clean-up,
  open loops, and evening out if that's on. Last run in `nightly.last`.
- **Clean-up** (`server/model/cleanup.ts`): formats North American phones as
  `(415) 555-0123`, lowercases emails, trims names, drops a repeated email
  or phone on one person. Every change is logged in `cleanup.last` so Undo
  restores it (skipping values edited since). Certain duplicates (same name
  and email or phone), people never in touch added 2+ years ago and
  reminders 90+ days late are only listed, for one-tap action.
- **Search by meaning** (`server/model/meaning.ts`, page `/people/meaning`):
  widens the question into related words and searches notes (FTS) and touch
  logs. Claude can use the same search (`search_notes`).

## Insights

No new tables. `/insights` and the "Keeping in touch" card on a person's
page read touches and people through `apps/web/src/server/model/insights.ts`:
one indexed join over `touches` × `touch_people` (read as plain rows) and
the live people list, then the maths in `@crm/core` (`insights.ts`) runs in
memory. About 120 ms for 40,000 touches and 3,000 people.

- **Weeks** start Monday, server local time (`weekIndex`, `weekStart`).
- **Streak**: weeks in a row with any touch; an empty current week doesn't
  break it yet (shown as "log a touch this week to keep it going").
- **On time**: a check-in is on time when it came within the person's
  effective cadence of the one before; same-day repeats don't count.
- **Circle health**: the same `touchHealth` as the dots. On track = nobody
  overdue; slipping = up to a quarter overdue; overdue = more.
- **Drifting**: 3+ touches, and now at least twice their median gap (a week
  minimum) and 3+ weeks since. Snoozed people are left out.
- **Most connected**: distinct people linked by relationships, introductions
  either way, or being at the same touch (touches with more than 12 people
  are ignored).

## Contacts and calendar sync

The Mac app reads Apple Contacts and the Mac's calendars (with permission)
and posts them to `/api/local/contacts/sync` and `/api/local/calendar/sync`.
`apps/web/src/server/model/sync.ts` turns them into rows in
`sync_suggestions`, shown on `/suggestions`. Nothing about a person changes
until a suggestion is accepted.

- **Contacts.** A card that shares an email, phone or profile with someone is
  linked to them in `external_links` at once; then whatever the card has that
  the person lacks becomes a `contact_update` (only additions, never
  overwrites; accepting runs `importContacts` with `mergeIntoId`). A card
  matching only by full name is a `contact_update` marked `sameNameOnly`,
  linked only when accepted. Anything else is a `contact_new`. Dismissing a
  `contact_new` links the card to null so it never comes back; a dismissed
  update comes back only when the card gains something new. Cards that leave
  Contacts drop their pending suggestions; nothing is ever deleted here.
- **Google Contacts** (`server/google/`) goes through the same matching with
  source `google-contacts`. The People API is read in full every hour (a page per
  1,000 people), so there's no sync token to expire. Settings and the encrypted
  sign-in live in app_settings `google`; after each read, `applyGoogleBook` accepts
  what the owner said not to ask about. Accepting a `contact_new` first looks for
  someone with the same email, phone or profile, so a person in both address books
  is made once.
- **Calendar.** A past, timed event whose guests include people here (by
  email), that you didn't decline and that has at most `maxAttendees` guests,
  becomes a `meeting` (accepting logs a `meet` or `video` touch at its start
  time). Skipped if you already logged a touch with them within six hours.
  With `autoLogMeetings` on (app_settings `sync.settings`) the touch is logged
  at once and the row is stored as accepted. Event ids are
  `<calendar id>@<start epoch>`, so each repeat of a repeating event counts.
- Last-run summaries live in app_settings `sync.contacts.last` and
  `sync.calendar.last`. Merging people moves their links and suggestions.

## Imported history

`server/model/history-import.ts` logs WhatsApp chats and another CRM's activity
file. Files are read in the browser (`whatsapp.ts`, `columns.ts`, `xlsx.ts` and
`unzip.ts` in `@crm/core`); only the result is posted.

- WhatsApp: one `text` touch per person per day you wrote something, one `call` or
  `video` touch per call that connected. In a group, a day counts for each person
  who wrote on a day you did.
- Every touch has a key in `auto_touches` (source `whatsapp` or `history`), so the
  same file twice adds nothing and a deleted touch stays deleted. Undo removes the
  keys too.
- A spreadsheet column can fill a custom field (`field:<id>`) or make one
  (`newField`, its kind guessed from every cell by `guessFieldKind`). `importContacts`
  makes the missing fields, never writes over a value someone already has, and what
  doesn't fit its field goes in the note. Our own CSV export reads back the same way.
- `dropEvents` takes these touches and notes out of `events` in the same
  transaction: rules and webhooks are about what happens now.

## Network

No new tables. `/network` (graph, warm intros, places and travel, gatherings,
gifts and dates) reads everything through `apps/web/src/server/model/network.ts`:
`loadNetwork` makes a few narrow reads (people, who was at which touch,
relationships, jobs, tags) and builds a symmetric link map in memory, about
150 ms for 5,000 people. The pure logic lives in `@crm/core`
(`packages/core/src/network/`).

- **Links** between two people: a relationship, being at the same touch
  (touches with more than 12 people are ignored), one introducing you to the
  other, or working at the same company (companies with more than 40 people
  here don't link everyone). Each has a strength and a label ("friends",
  "together 3 times", "both at Figma").
- **Tie strength** (0..1, `tieStrength`): how close a cadence you keep, how
  recently and how often (last year) you've been in touch, and starred.
  "You already know" in warm intros is a tie of 0.5 or more.
- **Warm intros** match a query against company names (now and before), tags
  and current job titles; a bridge is anyone linked to someone in that group,
  ranked by your tie with them times the link's strength.
- **Places** group people by normalized city (`placeKey`). Coordinates come
  from the people there, else a built-in list of major cities
  (`packages/core/src/network/cities.ts`). The map's land outline is
  generated once into `components/network/world-land.ts`; no tiles are loaded.
- **Trips** live in `app_settings`: `network.trips` (added by you),
  `network.trips.calendar` (found by the Mac app, which posts the next 60
  days of events to `/api/local/trips/sync`), `network.trips.calendar.dismissed`
  and `network.home` (calendar trips skip it; defaults to your most common city).
- **Gift ideas** (`giftIdeas`) read the person's summary, notes (theirs and
  ones mentioning them), talking points and touch notes, and quote the line
  each idea came from. Nothing is sent anywhere.
- Drafted texts are templates you edit and send yourself; nothing is sent.

## Email and the job-change radar

Settings → Email connects a mailbox over IMAP (Gmail, iCloud, Fastmail,
Yahoo or any IMAP server, with an app password stored encrypted in
`app_settings` under `email`). `server/email/imap.ts` reads it every 15
minutes, read-only: Gmail through All Mail (with Gmail's thread ids), others
through the inbox and Sent. The first run reads back 1 to 12 months; later
runs only UIDs after the last one read (`email.state`). The Mac app (or
anything with the local token) can post the same `IncomingEmail` shape to
`/api/local/email/sync`.

`server/model/email.ts` (`ingestEmails`) keeps only emails that involve
someone here, skipping lists, newsletters and no-reply senders:

- **Touches.** Each conversation logs at most one `email` touch per day;
  later emails that day join it. Off with "Log emails as touches".
- **Threads** are Gmail's thread id, else the first Message-ID in
  `References`/`In-Reply-To`.
- **Unanswered** (`unansweredEmails`): conversations whose latest email came
  from someone here, in the last 30 days (60 on a person's page), not marked
  "No reply needed" (`handled_at`).

The radar (`server/model/job-radar.ts`) adds `job_change` rows to
`sync_suggestions` (source `job-radar`, one per person and company):

- **Email signatures** under the sender's name ("Head of Design | Figma"). At
  a work address the company must match the domain; at gmail and the like
  the signature must name a title too.
- **A new work address**: someone here by full name (unique) writing from a
  company domain they don't have yet. Accepting adds the address.
- **LinkedIn re-imports**: a matched person whose LinkedIn company differs.
- Never suggested: their current or a past company, or a finding older than
  when you typed in their current job. Only the newest guess per person
  waits; a dismissal sticks for that company.
- Accepting ends current jobs (month of the finding), adds the new one, and
  (unless unticked) adds "Congratulate them…" to talk about next time.
  Undo puts it all back.

## Comms sync

Comms installs the CRM as a remote app by URL (`/api/comms`, handler in
`apps/web/src/server/comms/handler.ts`). GET is the manifest; POSTs carry a
`Comms-Signature` HMAC made with the `cps_…` secret pasted in Settings →
Comms (stored encrypted in app_settings `comms`). No migration: it uses
`external_links`.

- `source = 'comms'`, `external_id` = Comms contact id → the person. Found by
  link, then email, then phone (last 10 digits). Merging moves links.
- `source = 'comms.log'`, `external_id` = `<conversation id>@<last message
time>`: one row per logged stretch, so a retried close never logs twice.
- Comms → CRM (`upsertCommsContact`, `logCommsConversation` in
  `server/comms/sync.ts`): adds missing people (`source = 'comms'`, tag
  _Comms_) and missing emails/phones, never overwrites; logs a `text` touch.
- CRM → Comms (`pullCommsContacts`): people linked to Comms whose row or jobs
  changed after the cursor `<ms>:<person id>`, 100 a page, keyset paging so
  bulk edits in one instant don't loop. Comms updates names and companies only.
- The manifest id `personal-crm` must never change (Comms keys installs by it).
