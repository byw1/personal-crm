# Performance

Target: every page answers in well under a second, and stays small enough for
a phone over Tailscale, with 5,000 people in the CRM.

## Check every page: `pnpm budget`

```sh
pnpm build && pnpm budget           # every page, with 5,000 made-up people
pnpm budget --only=/,/circles       # just these
```

It fills `.data/budget-5000` the first time (about half a minute), starts the
built app, opens every page under `app/(app)` and compares its weight, its
scripts and its time with `scripts/page-budget.json`. **CI runs it on every
pull request and fails when a page is over.** A new page is picked up by itself
and gets the default limits; one with an `[id]` in its address needs an example
in `scripts/page-budget.mjs`.

Everything in `@crm/core/shared` loads on every page. Code only one part of the
app needs gets its own entry, like the file readers in `@crm/core/imports`.

Over the limit? Show fewer rows and link to the rest. If the page really needs
it, raise its limit in the JSON and say why there. The time limit is loose, as
CI machines vary: it's there to catch a page that got several times slower.

The seed (`pnpm seed:demo 5000`, `packages/db/src/seed-demo.ts`) is
deterministic: ~5,000 people, ~400 companies, touches, notes, tags, birthdays,
reminders and email, with some same-name people for the duplicates page. When
you add a table that a page reads, add rows for it there, or the check measures
an empty page.

## Rules that keep pages fast

- **Never send everyone to the browser.** Pick a person with `PersonPicker`
  (`components/person-picker.tsx`), which searches as you type, not a
  `<select>` of every name. Lists page: People and Companies show 100 at a time.
- **Filter over everyone, load only the page.** `pagePeople()` reads the few
  columns that health needs for all matches, filters and sorts, then loads
  full rows for the page alone. A health filter applied after a `limit`
  silently misses people.
- **Cap long backlogs.** Today shows 8 people due and 20 reminders before
  "Show all"; the weekly review takes the 50 most overdue; the duplicates page
  shows 50 pairs.
- **Ask for columns, not rows, when reading everyone.** `select({ p: people })`
  over 5,000 people takes three times as long as the handful of columns the
  page uses. Read once and share the result: Today's list, "coming up" and
  "even out" all come from one read.
- **Send the browser what it shows.** Everything passed to a client component is
  sent twice, as HTML and as data. Pass a few fields, not a whole person.
- **"And 1,900 more" beats 1,900 rows.** Circle suggestions names 40 people per
  circle and moves the rest with one tick box: the page sends the choice, and the
  server works out who that is (`restMoves()`).
- **⌘K searches names on the device.** `/api/names` is the one list of
  everybody the browser gets: name, nickname, employer and closeness, nothing
  else. It's fetched outside any page, kept in IndexedDB, answered with 204 when
  unchanged, and deleted on sign-out (`lib/name-index.ts`). Don't add details to
  it; the server search covers those.
- **No `in (…)` with an unbounded id list.** SQLite caps bound variables;
  group or join instead.

## Rules that keep saving fast

- **Index every column that points at another table.** Deleting a touch makes
  SQLite look for emails, notes and reminders that point at it, and without an
  index it reads each table to the end. `packages/db/test/fast-writes.test.ts`
  fails when one is missing.
- **Group once, then look up.** `rows.filter((r) => r.personId === p.id)` inside a
  loop over everyone is 25 million steps with 5,000 people. Use `groupBy()` and
  `firstBy()` (`lib/group.ts`).
- **One transaction for a batch.** Each one is a save to disk. Keep a batch that
  runs beside the web server to about a hundred rows, so a tap can get in between.
- **A search trigger names its columns** (`AFTER UPDATE OF …`), so starring someone
  doesn't index them again. `narrowSearchTrigger()` in `packages/db/src/client.ts`
  does it for the oldest one, which a migration can't change.
- **Drizzle's statements are compiled once** and kept (`reuseStatements()`, same
  file), so there's no need to `.prepare()` a query in a loop.

## Measured (5,000 people, `next start`, a 4-core cloud machine)

| Page               | Before   | After  |
| ------------------ | -------- | ------ |
| Today              | 680 ms   | 68 ms  |
| Circle suggestions | 1,651 KB | 76 KB  |
| Email              | 611 KB   | 149 KB |
| Circles            | 417 KB   | 80 KB  |
| Gifts & dates      | 266 KB   | 170 KB |
| Duplicates         | 234 KB   | 137 KB |

| Saving                       | Before | After |
| ---------------------------- | ------ | ----- |
| Star 1,700 people            | 270 ms | 12 ms |
| Move 500 people to the trash | 144 ms | 5 ms  |
| Delete 500 touches for good  | 898 ms | 57 ms |
| Empty 500 people from trash  | 3.5 s  | 0.5 s |
| Export a spreadsheet         | 808 ms | 81 ms |
| API: who's due               | 220 ms | 16 ms |
| Store 3,000 emails           | 5.7 s  | 2.5 s |
| Import 5,000 contacts        | 6.9 s  | 4.0 s |
| Accept 5,000 Apple contacts  | 10.5 s | 4.3 s |

Today's time went into "even out", which walked the calendar again for each of
2,200 overdue people.

## Instant, live and offline

Every screen should feel like it answers in under 100 ms, stay current on
every device, and keep working without a connection.

- **Taps are optimistic.** Called / Texted / Met, snoozes, and ticking off,
  snoozing, deleting or adding a reminder show their result at once and save
  in the background (`components/check-in.tsx`). A refused save puts the row
  back and says why.
- **The outbox.** Those taps go through `outbox().submit(...)`
  (`lib/outbox.ts`, wired in `components/shell/outbox.ts`). When the server
  can't be reached, or takes over 8 seconds, the tap is kept in
  `localStorage` and sent when it's back. Each tap carries an `op_…` id and
  the time it was made: touches are dated when tapped, and the server
  answers a repeat of an id it has seen with the first answer
  (`once()` in `server/checkin-actions.ts`), so nothing is logged twice. New
  one-tap actions should take an `OpMeta` and go through the outbox too.
- **Live sync.** `/api/live` is a Server-Sent Events stream. A read-only
  connection polls `PRAGMA data_version` each second while a tab listens, and
  only content-table changes count (`server/live-fingerprint.ts` skips
  sessions, jobs, settings and the like). The shell refreshes the open screen
  on each change, waits while you type, and hidden tabs close their stream
  and catch up when shown.
- **Pages load ahead.** Hovering a link for 65 ms, touching it or tabbing to it
  prefetches the page (`components/shell/intent-prefetch.tsx`), and
  `experimental.staleTimes` keeps visited pages for 30 s (prefetched ones
  60 s). Live sync and every save clear that cache.
- **Offline pages.** The service worker (`public/sw.js`) still gets every
  page from the server first, and saves a copy. With no server, or no answer
  in 5 s, it shows the saved copy, and the pill says "Offline · saved 2:14 PM"
  until the server is back, when the page refreshes itself. The main screens
  and up to 24 people linked from the open one are saved in the background.
  Signing out deletes every saved page.
- **Cost.** The change check runs only when SQLite's data version moves:
  about 3 ms with 5,000 people. One stream per visible tab.

## Background work has its own process

Email sync, Google Contacts, backups, notifications, the nightly pass, rules and webhooks run in
a **jobs process**, not in the web server. SQLite and mail parsing work in one go,
so in the web server every tap waited for them.

- **How it starts.** `instrumentation-node.ts` calls `startJobs()`
  (`server/jobs/host.ts`), which starts `.next/jobs/jobs.mjs` as a child of the web
  server. The Mac app, the Mac service, Docker and `pnpm start` all get it with no
  setup, and it ends when the server does. It restarts by itself if it crashes;
  Settings → Status shows it. It runs at low priority, so taps go first.
- **Building it.** `pnpm build` bundles `server/jobs/main.ts` with esbuild after
  `next build`. Background code can't import page code (`next/headers`,
  `revalidatePath`); the build stops if it does. Live sync refreshes open tabs.
- **A new background job** goes in `server/jobs/tasks.ts`: its timer in
  `startSchedules()`, and a name in `JOBS` if a button can ask for it. Pages call
  `runJob('email')`, never the runner itself, or two copies could run at once.
- **Swapping the database file** (a restore) goes inside
  `withJobsStopped(async () => …)`, which stops the process, runs yours and starts
  it again.
- **Two processes write.** `createDb()` makes every transaction take the write lock
  up front, so they queue rather than fail. Keep background transactions short: a
  page that saves waits for them.
- **Switches.** `CRM_JOBS=inline` runs the work in the web server, as `pnpm dev`
  does. `CRM_JOBS=off` runs no timers.
