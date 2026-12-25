# Performance

Target: every page answers in well under a second, and stays small enough for
a phone over Tailscale, with 5,000 people in the CRM.

## Try it with 5,000 people

```sh
pnpm --filter @crm/db build
export CRM_DATA_DIR=/tmp/crm-perf
node packages/db/dist/migrate.js
pnpm seed:demo 5000      # refuses a database that already has people
pnpm build && pnpm --filter @crm/web start
```

The seed is deterministic: ~5,000 people, ~400 companies, touches, notes,
tags, birthdays and reminders, with some same-name people for the duplicates
page.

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
- **⌘K searches names on the device.** `/api/names` is the one list of
  everybody the browser gets: name, nickname, employer and closeness, nothing
  else. It's fetched outside any page, kept in IndexedDB, answered with 204 when
  unchanged, and deleted on sign-out (`lib/name-index.ts`). Don't add details to
  it; the server search covers those.
- **No `in (…)` with an unbounded id list.** SQLite caps bound variables;
  group or join instead.

## Measured (5,000 people, `next start`, local)

| Page          | Before            | After          |
| ------------- | ----------------- | -------------- |
| People        | 873 KB (all 500*) | 224 KB, 0.07 s |
| Person        | 748 KB            | 90 KB, 0.03 s  |
| Weekly review | 1.3 MB, 0.66 s    | 47 KB, 0.09 s  |
| Today         | 345 KB            | 141 KB, 0.13 s |
| Duplicates    | 716 KB            | 191 KB, 0.06 s |
| Companies     | 477 KB            | 130 KB, 0.02 s |

\* The People list used to stop at 500 rows without saying so.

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
