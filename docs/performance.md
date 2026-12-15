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
