# Dates, times and phone numbers

Settings → Region & display. One setting for the whole app, stored in
`app_settings` under `region`: the country, plus the date order, clock and
first day of the week (each starts as what's usual there). A new install takes
the country from the browser's language; an older one keeps US dates, a
12-hour clock and Monday weeks until a country is picked.

## Writing a date

Never call `toLocaleDateString` or hard-code "Dec 21". From `@crm/core/shared`:

- `formatDate`, `formatTime`, `formatDateTime` for a moment.
- `shortDay`, `formatMonthDay`, `formatPartialDate`, `formatDayRange` for
  calendar days (`YYYY-MM-DD`). `dayText` is what they're made of.
- `weekStart`, `weekIndex`, `weekdaysInOrder` for weeks.
- `formatCount` for big numbers.

They read `currentRegion()`, kept once per process on `globalThis`. The server
loads it with the database (`server/db.ts`, `instrumentation-node.ts`), and the
jobs process when it starts and again when it's told of a change (the `region`
job); the browser gets it from `RegionProvider` in the signed-in
layout. Tests start on the US default; call `setRegion(regionFor('GB'))` and
reset with `setRegion(null)`.

## Phone numbers

Numbers are stored as typed. Two functions matter:

- **`phoneKey(value)`** decides whether two numbers are the same: the last 10
  digits of the international form. A number starting with `+` has the same key
  in every country. Conversations from Messages are saved under these keys
  (`comm_days`, `comm_threads`), so don't change what a `+` number gives.
- **`tidyPhone(value)`** (server only) writes a number the local way at home
  and the international way otherwise. It never returns a number whose
  `phoneKey` differs from the original's.

Changing country (`server/model/region.ts`) first adds the country code to
numbers that were local to the old country, then moves saved conversations
whose person now has another key. "Next week" and "this weekend" in snoozes
still mean Monday and Saturday everywhere.
