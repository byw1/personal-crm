# Messages & Calls

The Mac app can read Messages and the call history on the Mac it runs on,
so texts and calls fill in the CRM by themselves. It only reads: it never
sends a message or places a call. Nothing leaves the Mac: the only place it
sends anything is the CRM server on the same machine.

For people: open the Mac app, **Messages & Calls**, turn on Full Disk Access
(step 1 on that screen walks through it), then the switches.

## What it does

| Feature              | Where it shows                         | How                                                                                                                                       |
| -------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Texts become touches | Person timelines, Today                | One "Texted" touch per person per day you sent them a message. Days only they wrote don't count (they're in Waiting on you).              |
| Calls become touches | Person timelines                       | Each call or FaceTime that connected, with its length.                                                                                    |
| Waiting on you       | Today (top 5), `/waiting` (`g y`)      | People whose last message or missed call, in the last 30 days, came after anything you sent, any touch you logged, and your last "Done".  |
| Sort circles for me  | `/circles/suggest` (button on Circles) | Ranks everyone by days in touch (90 days and a year), message counts and call minutes, then suggests moves. Works from touches alone too. |
| Text your CRM        | Suggestions → Texts to your CRM        | Notes you send yourself in Messages (after turning it on) arrive in the capture box, prefilled, to check and save.                        |

## Rules

- **People are matched by phone or email** on their page: phones on the
  last 10 digits, emails lowercased (`handleKey` / `methodKey` in
  `apps/web/src/server/model/messages.ts`). Strangers and short codes are
  counted but never shown.
- **Backfill:** the first sync counts the last year (for circle
  suggestions) but logs touches only from 30 days before it
  (`comms.touchSince` in `app_settings`), so timelines don't fill with a
  year of texts.
- **Re-running is safe.** The Mac sends whole days, which replace what's
  stored; thread times only move forward; auto touches are keyed in
  `auto_touches` (`<person>:<day>` for texts, the call id for calls).
- **Your edits win.** Delete an auto touch and it stays deleted. If you
  logged a text (or a call within two hours) yourself, no auto touch is
  added.
- **What's stored:** counts per phone/email per day (`comm_days`), the time
  of the last message each way and the first line of their last unanswered
  message (`comm_threads`), and notes you texted yourself as suggestions.
  Never whole conversations.
- **Group chats** are off by default. On, a group of up to 8 people counts:
  your messages for everyone in it, theirs for whoever sent them. Waiting on
  you is one-to-one only.
- Turning **Text your CRM** on only picks up notes from then on, and the
  server ignores any older than three days.

## How it fits together

| Piece                                                             | File                                                                   |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Reading `chat.db` and `CallHistory.storedata` (SQLite, read-only) | `apps/mac/Sources/CRMMac/CommsReader.swift`                            |
| Every-minute sync, cursors, switches (UserDefaults)               | `apps/mac/Sources/CRMMac/CommsSync.swift`                              |
| The screen and Full Disk Access steps                             | `apps/mac/Sources/CRMMac/CommsScreen.swift`                            |
| `--self-test` against made-up databases                           | `apps/mac/Sources/CRMMac/CommsSelfTest.swift`                          |
| `POST /api/local/comms/sync`, `GET /api/local/comms`              | `apps/web/src/app/api/local/[...path]/route.ts`                        |
| Storing, touches, Waiting on you, captures                        | `apps/web/src/server/model/messages.ts`                                |
| Circle ranking                                                    | `apps/web/src/server/model/circle-suggest.ts`                          |
| Tables                                                            | `packages/db/src/schema/messages.ts` (migration `0008_messages_calls`) |

Messages' database keeps newer messages' text only in `attributedBody`, an
archived `NSAttributedString`; `CommsReader.attributedBodyText` pulls the
string out. Dates are nanoseconds since 2001 (seconds on old macOS). Tapbacks
(`associated_message_type` ≠ 0) and system rows (`item_type` ≠ 0) are skipped.
The call history's `ZCALLTYPE` is 1 for phone, 8 for FaceTime video, 16 for
FaceTime audio.

Full Disk Access can't be asked for in a dialog; the app checks by opening
the files (`EPERM` means no), links to the right Settings pane, and rechecks
every two seconds while the screen is open.
