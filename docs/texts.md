# Texts, the week plan and acting from notifications

Four features that turn the CRM's nudges into one tap. **Nothing here sends a
message to anyone unless you tap Send on that exact text.**

## Send texts (`/send`, `g m`)

A stack of cards: birthdays today, texts your week plan put on today, then
everyone due, most overdue first. Each card shows why they're there, your last
note, open talking points and a drafted text you can edit (✦ Rewrite asks
Claude, when AI is on). Send, ⌘↵ or a swipe right sends it; Skip, ← or a
swipe left moves on; Snooze a week quiets them. Every send has an Undo.
`/send?person=<id>` puts one person first (the Text button on their page and on
notifications).

How Send works (`apps/web/src/server/model/outbox.ts`):

- **On this device** (default): Send opens Messages with the text filled in (an
  `sms:` link) and logs a "text" touch. You still press send in Messages.
- **From the Mac** (Settings → Texts & plan, off by default, and only while the
  Mac app has checked in within 90 s): Send queues the row with an Undo window
  (`send_after`, 10 s by default). The Mac app (`apps/mac/.../Messages.swift`)
  asks `GET /api/local/outbox`, claims each row (`outbox/claim`, queued →
  sending, only once), sends it with Messages (iMessage, then SMS) and reports
  `outbox/result`. A sent text logs the touch. A failed text, or one claimed
  with no report for 5 minutes, is marked failed and **never retried by
  itself**; Retry on the send screen re-queues it.

Table `outbox` (migration `0006_outbox`): draft → queued → sending → sent /
failed, or cancelled. Drafts come from the week plan (`plan_day`).

## Plan the week (`/plan`, `g w`)

`server/model/plan.ts` + `@crm/core` `plan.ts`. The window is Monday–Sunday
when made on a Sunday, otherwise today to Sunday (or next Sunday if fewer than
three days are left). Everyone due by the window's end is spread over the
days, at most `perDay` (3) a day, most overdue first; birthdays land on their
day. A dinner is suggested for 3–4 overdue people in one city (else one
circle) on a Thursday, Saturday or Friday. With AI on (feature `plan`), Claude
rewrites each text from that person's notes plus a focus line
(`server/ai/plan.ts`); who and when stay as the rules decided.

The plan is kept in `app_settings` `plan.week` (with your edits) until
approved or started over. Approve saves each ticked text as an outbox draft
for its day, snoozes each person until their day, and adds a reminder to send
the dinner invite two days before. A notification nudges on the plan day/time
(`plan.settings`, default Sunday 17:00) until the week is approved.

## Buttons on notifications

`server/notify/act.ts`. Reminder notifications get Done / Tomorrow / Text;
birthdays get Text; the digest email gets Done / Snooze a week / Text under
each line. Push and email buttons carry a signed token (HMAC with the app
secret, one action on one person or reminder, 7 days, usable once; used nonces
in `notify.act_used`). `POST /api/notify/act {token}` does it without a
session. Email links open `/act/<token>`, which only acts when you press its
button (mail scanners open links). The Mac app registers notification
categories and posts `notifications/act {id, action}`. **Text never sends;**
it opens `/send?person=`.

## Reply to the digest

`server/notify/reply.ts`, `imap.ts`, parser in `@crm/core` `reply.ts`. Off by
default (`digest.reply`). When on, each digest email has a Message-ID with a
random code (kept two weeks in `digest.reply_ids`). Every ~2 minutes the
notification tick reads unread inbox mail from the last 3 days over IMAP (same
login as SMTP), looks at headers only, and opens just the replies that answer
one of those codes **and** come from the digest's To address. Those are acted
on, marked read and answered with what was done. Other mail is never opened
or marked read.

Commands (one per line or comma): `called / texted / met / coffee with /
facetimed / emailed NAME [yesterday]`, `snooze NAME [2 weeks | till Friday |
tomorrow | next month | until Jan 5]`, `done <reminder words or NAME>`, `note
NAME: text`. Names match exactly, then by unique first name or nickname,
preferring people who are due; an ambiguous name is reported, never guessed.
Settings → Texts & plan has a "Try a reply" box (dry run).
