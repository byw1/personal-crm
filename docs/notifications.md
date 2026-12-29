# Notifications

The CRM nudges you: a morning digest (who's due, today's reminders, birthdays
coming up), and one notification per reminder or date on its day. Settings →
Notifications sets the times, quiet hours, time zone and channels.

## How it works

- `apps/web/src/server/notify/runner.ts` ticks once a minute (started from
  the jobs process, docs/performance.md; `CRM_NOTIFICATIONS=0` turns it off).
- `engine.ts` queues `notify:digest` / `notify:alerts` jobs in the jobs table
  once their time has come (dedupe keys: once a day), runs them, and writes rows
  to `notifications`. A row made in quiet hours gets `deliver_after` = the end of
  quiet hours. The digest is skipped if the server comes up more than 4 hours
  after its time; alerts still go out that day.
- Each channel marks its own `*_sent_at`, so every row goes out once per channel.
  Rows older than 24 hours are never delivered.

## Channels

- **Web push** (`push.ts`): VAPID keys are generated once and kept in
  `app_settings` (`push.vapid`); changing them cuts off every device. Each
  phone or browser turns it on from the settings page. iPhone needs iOS 16.4+,
  the app added to the Home Screen, and the https (Tailscale) address. Dead
  subscriptions (404/410) are deleted. `public/sw.js` shows them and opens the
  row's `url` on tap.
- **Mac app**: polls `GET /api/local/notifications` on its 10-second tick,
  shows them with UNUserNotificationCenter, then `POST notifications/ack`.
- **Email** (`email.ts`): the digest only, over SMTP with nodemailer, as a
  `notify:email` job so failures retry. The password is AES-GCM encrypted with
  the app secret; if the secret changes it must be entered again. Links point at
  `APP_URL`, else the address the settings were last saved from.

## Buttons and replies

Reminder and birthday notifications carry buttons (Done, Tomorrow, Text), and
the digest email has them under each line; you can also reply to the digest
("called Sarah, snooze Tom"). See [texts.md](texts.md).
