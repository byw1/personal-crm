# Scan, event mode and follow-ups

Getting new people in without typing, and following up without forgetting.

## Scan (`/scan`, ⌘K "Scan a card…", New person → "Scan it")

Take a photo (phone camera), pick a picture, paste a screenshot (⌘V) or drop
one on the page. It fills in the New person form; nothing saves until you press
**Add person**.

- **QR codes are read in the browser** (`jsqr`, lazy-loaded): vCard, MECARD and
  LinkedIn-profile codes, which most conference badges carry. Works with AI off.
- **Printed cards and screenshots** need AI on with **Scan cards and badges**
  switched on in Settings → AI. The picture is shrunk to 1600px JPEG in the
  browser and sent to Claude (`server/ai/scan.ts`), which returns fields only.
  Claude's reading wins; the QR fills gaps.
- With AI off and no QR, the page says so and points to Paste a signature
  (on iPhone: press and hold text in a photo to copy it).

## Event mode (`/events`, `g e`)

Start an event by name. While it's on, Today shows a card for it, and the
events page is a rapid-add form: a badge scan or first name + a few words,
Enter, next. Each person gets the event as a tag, "Met at <event>" as how you
met, today as the day you met, the words as a note, and (if the event has
follow-ups on, the default) a follow-up sequence. One event is on at a time;
an ended event can be resumed (day two).

## Follow-up sequences (`/follow-ups`, `g f`)

Three ordinary reminders: a thank-you the next day, a check-in at 3 weeks,
coffee at 2 months (`FOLLOW_UP_STEPS` in `packages/core/src/intake.ts`). They
show on Today like any reminder; the Follow-ups page adds a ready draft for
each (template, or ✨ Claude with the Check-in texts feature on) with Open in
Messages / Email / Copy, then **Mark as sent** (logs a text or email touch and
ticks the reminder) or **Skip**. **Nothing is ever sent by the app.** The
morning after an event, Today shows "Follow up with N people from <event>".

Start one from scan, event mode or the **Plan follow-ups** box on New person.
A person has at most one running sequence; Stop removes its open reminders.

## Storage

No migration. `app_settings`:

- `intake.events`: the events (id, name, startedOn, endedAt, followUps,
  personIds).
- `intake.followups`: reminder id → { personId, step, eventId }. Records for
  deleted reminders are pruned once the map passes 300 entries.

Code: `server/model/intake.ts` (all reads/writes, tested in
`apps/web/test/intake.test.ts`), `server/intake-actions.ts`, components
`scan.tsx`, `scan-flow.tsx`, `event-mode.tsx`, `follow-ups.tsx`,
`intake-today.tsx`. e2e: `e2e/intake.e2e.ts` (uses `fixtures/vcard-qr.png`).
