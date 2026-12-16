# Debriefs and meeting follow-ups

Three ways to get what happened into the CRM without typing it up:

1. **Voice debrief** (`/debrief`, ⌘K "Debrief", `g d`, the 🎙 link under
   Today's capture box, or **Debrief** on a person's page). Hold the mic and
   ramble for a minute after a dinner. A quick tap keeps it listening until
   the next tap. Where the browser can't listen, the keyboard's own dictation
   key works in the text box.
2. **"How did it go?" after each meeting.** When a meeting on your calendar
   with people here ends, a notification asks how it went (phone push and the
   Mac app, held through quiet hours). It opens `/debrief?meeting=…`: **Fine,
   just log it** logs the meeting in one tap, **Didn't happen** dismisses it,
   or say how it went. Today shows the same list under "How did it go?".
   Turn it off in Settings → Notifications ("After each meeting").
3. **Meeting notes and transcripts.** Paste them, or open a `.vtt`, `.srt`,
   `.txt` or `.md` file, under "Paste meeting notes"; or send them in from
   Zapier, n8n, a Shortcut or Granola (below). Sent-in notes wait on Today,
   on /suggestions and as a notification until you sort them.

All three go through the same steps: **draft, review, save**. The draft
matches every name to someone here (or offers to add them, or leaves them
out), and shows the note, talking points and reminders for each person.
Untick anything wrong, then **Save all**: one touch for everyone who was
there, plus the notes, talking points and reminders. The toast's **Undo**
takes all of it back, including anyone it added.

## With and without AI

- **AI on** (Settings → AI, "Debriefs and meeting notes"): Claude splits the
  text per person: a note for each, things to bring up next time, and
  reminders with days. It gets the text, today's date, the meeting title and
  the names of the people already known to be there. Never phone numbers,
  emails or addresses. Unknown people who were only talked about are left
  out by default.
- **AI off, or Claude unreachable**: the built-in rules find the people (the
  ones you picked, the meeting's attendees, "with Sarah" phrases, transcript
  speakers like `Sarah Chen: …`), how you met, and a follow-up ("follow up in
  2 weeks"). What you said is kept as one note on the first person,
  mentioning the rest so it shows on every timeline.

## Sending notes in

`POST /api/capture/transcript` with the same `Authorization: Bearer <key>`
as the other capture routes (Import & export → Capture):

```json
{
  "title": "Intro call with Stripe",
  "text": "Sarah Chen: …",
  "start": "2026-12-16T17:00:00Z",
  "attendees": [{ "name": "Sarah Chen", "email": "sarah@stripe.com" }, "Tom Lee"],
  "id": "granola-123",
  "from": "Granola"
}
```

Only `text` is required (`transcript`, `notes` or `summary` work too). Or
send the text as `text/plain` with `?title=&start=&id=&from=` in the address.
Sending the same `id` again updates the waiting one. Attendees are matched
by email, then by full name; speakers named in full in the text are matched
too. The answer includes `url`, the page that sorts it.

## Rules

- Code: `server/model/debrief.ts` (draft, save, undo, meeting queue, pings),
  `server/ai/debrief.ts` (Claude's reading), `server/debrief-actions.ts`,
  `components/debrief.tsx`, `packages/core/src/transcript.ts` (cleaning
  captions, finding speakers).
- Meetings come from the Mac app's calendar sync (`sync_suggestions`, kind
  `meeting`); sent-in notes are kind `transcript`, source `transcript`.
  A transcript can't be accepted blind from /suggestions ("Log all" skips
  it): it has to be sorted.
- Pings: `makeMeetingPings` runs on every notification tick and right after
  a calendar sync or a sent-in transcript. Only meetings that ended in the
  last 12 hours get one (a first sync of old meetings doesn't flood you), and
  each once (`dedupe_key` `meeting:<event id>:<start>`). An auto-logged
  meeting still gets one, for the note; its debrief adds to the same touch.
- No migration: notification kind `meeting` and suggestion kind `transcript`
  are new values in existing text columns.
