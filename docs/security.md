# Security

The CRM is one person's data on one machine, reached over the LAN and
Tailscale. These are the protections in place and where they live.

## Sign-in

- Sessions: a random 32-byte token in the `crm_session` cookie (`HttpOnly`,
  `SameSite=Lax`, `Secure` over https). Only its SHA-256 is stored. See
  `apps/web/src/server/session.ts` and `docs/passkeys.md`.
- Failed sign-ins are limited (`apps/web/src/server/rate-limit.ts`): 5 misses
  per 15 minutes from one address, and 30 per hour from everyone together, so
  faking `X-Forwarded-For` doesn't buy unlimited guesses. Passkey and password
  sign-in share the limit. Counts are in memory and reset on restart.
- Every page in `app/(app)` starts with `await requireUser()`, and so does its
  `generateMetadata`. The layout's check alone isn't enough: Next.js renders
  layout and page together, so the page's contents would go out in the body of
  the redirect to sign-in. `test/page-guard.test.ts` fails if a page forgets.
- Wrong capture keys (iOS Shortcut) have their own limit: 10 per 15 minutes per
  address, 50 per hour overall.

- Changing the password asks for the current one, or a passkey, and signs every
  other device out. Setting it lives in one place, `server/password.ts`.

### A forgotten password

`/recover` sets a new password with a one-time code (`packages/db/src/recovery.ts`)
and signs every device out. Codes are 12 characters from a 32-letter alphabet
(60 bits), stored only as SHA-256, and share the sign-in limit. They come from:

- the ten saved codes made in Settings → Sign-in, which don't expire;
- email, if email is set up in Settings → Notifications (15 minutes, at most 3
  an hour). It's a code, not a link, because the request's host can be faked;
- the machine itself (15 minutes): Reset Password… in the Mac app's menu, or
  `docker compose exec app node packages/db/dist/reset-password.js`. Whoever can
  run that can already read the database.

### Security log and new devices

`security_events` (`server/model/security-log.ts`) records sign-ins, wrong
passwords, password and passkey changes, keys made, used, refused and revoked,
phones paired and exports, with the address and browser. Repeats share a row,
so a busy key adds one row a day. Kept a year. Log new kinds of access with
`noteSecurity()`; never put a password, key or code in `detail`.

A browser is recognised by the `crm_device` cookie, stored as SHA-256 in
`known_devices`. A sign-in without a known one sends a notification that
ignores quiet hours, and Today asks "Was this you?" on every device but the
new one. "No" ends that session and forgets the other known devices.

## API keys

The public API, the MCP server and the browser extension use API keys from
Settings → Integrations (docs/api.md): `crm_<prefix>_<secret>`, stored only
as SHA-256, read-only or read-and-change, revocable. Wrong keys are limited
like capture keys (10 per 15 minutes per address, 50 an hour overall). These
routes take no cookies, so they aren't open to CSRF, and they send no CORS
headers, so web pages can't call them from a browser (the extension can,
because it holds host permission for the CRM's address). Webhook bodies are
signed with a per-hook secret (`CRM-Signature`).

New keys stop working after 90 days unless another time (or never) is chosen;
Renew starts the same time again. Keys made before expiry existed never expire. Check a
key's state with `keyState()` in `platform/keys.ts`. A webhook keeps sending
after the key that made it expires; delete it in Settings → Integrations.

## Private people

`people.private` hides someone from everything that uses a key: the API, MCP,
the extension, webhooks, polled events, the capture key and Comms. Anything
that involves them (a touch, a reminder, a note that @mentions them) is hidden
whole, and asking for them by id answers exactly as if they didn't exist. Only
a signed-in person can turn it on or off. They still show in the CRM itself,
notifications, the Mac app and your own paired iPhone.

Any new query that answers a key must go through `platform/private.ts`
(`visiblePerson` and friends in SQL, `isVisiblePerson` for one id, and
`searchIndex(…, { only: visibleSearch })` for search).
`test/private.test.ts` calls every read route in the OpenAPI description and
every MCP tool, and fails if a private person shows up. Not caught: their name
typed as plain text in someone else's note.

## Claude

[claude.md](claude.md) has the details. In short: connecting uses OAuth with
PKCE, tokens are stored only as SHA-256, and answers go only to Claude or to an
app on this computer. Claude on the web needs an internet address, which is off
by default; while it's on, only the MCP and sign-in routes answer from the
internet, and only connections you allowed get in.

## Cross-site requests

- Server actions: Next.js refuses a POST whose `Origin` doesn't match the host.
- Route handlers that accept the session cookie for a POST (`/api/capture/*`)
  call `sameOrigin()` (`apps/web/src/server/same-origin.ts`), which refuses
  other sites and other apps on the same machine (another port is another
  origin but the same "site", so `SameSite=Lax` alone doesn't cover it).
- Bearer-key routes (`/api/capture/*` with a key, `/api/local/*`) don't use
  cookies, so they aren't exposed to CSRF.

## Headers

Set for every response in `apps/web/next.config.mjs`: a Content-Security-Policy
(only this origin; no plugins, no framing, forms post only here),
`X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`,
`Cross-Origin-Opener-Policy`/`Resource-Policy: same-origin`, a
`Permissions-Policy` that turns off camera, microphone and location, and HSTS
(browsers only honour it over https).

Inline scripts are still allowed: Next.js streams page data inline and the
theme script must run before paint. Moving to nonces would make every page
dynamic.

## Notes (markdown)

`components/markdown.tsx` renders notes with react-markdown, which doesn't
render raw HTML and drops `javascript:` and other unsafe link schemes. Links
starting `/` open in the app; `//host` links are treated as external.

## Encrypted data

Settings → Backups → Encrypt this CRM encrypts the live database, every backup,
and, if you leave the box ticked, the backups you already have. It's off until
someone turns it on.

**What it protects.** Someone who gets a copy of the data folder, a backup, a
synced folder or a discarded disk reads nothing. It doesn't protect against
someone using your unlocked machine or signed in as you: the CRM has to open
its own data, so the key is there too. On a Mac mini that starts the CRM before
anyone signs in, and on Linux, the key is in a private file in your home folder,
so a thief with the **whole disk** has both. Turn on FileVault (or LUKS) for that.

**The recovery key** is 160 random bits, written as eight groups of four. It's
shown once while setting up and again in Settings after typing the password. The
machine keeps a copy outside the data folder, in the first place that fits
(`packages/db/src/database-key.ts`):

1. `CRM_DATABASE_KEY`, or a file named by `CRM_DATABASE_KEY_FILE`. In Docker this
   is the only one, because a container's disk goes away with it.
2. The macOS Keychain, when the CRM runs in a login session (the Mac app).
3. `~/.config/personal-crm/database-<id>.key`, readable by its owner only.

If the data arrives on a machine without the key, the CRM's address shows a page
asking for it before anything else starts.

**Turning it on or off** (`encryption.ts`, `convert.ts`): save the key and read
it back, take a locked backup, encrypt a copy, compare it with the original table
by table, then swap it in with one rename. A crash at any point leaves a working
database. It refuses while another process has the file open.

**Without the app:** `node packages/db/dist/encryption-cli.js` has `status`,
`encrypt`, `decrypt`, `unlock`, `show-key` and `export <file>`.

**Without this project at all:** the file is standard SQLCipher 4 with a raw key.
That key is HKDF-SHA256 of the recovery key without its dashes, with an empty
salt, the info text `personal-crm database key v1` and 32 bytes of output. In the
`sqlcipher` shell: `PRAGMA key = "x'<64 hex digits>'";`

**For developers.** Open the database only with `getDb`, `openSqlite` or
`openSqliteReadonly` from `@crm/db`; a bare `new Database(path)` can't read an
encrypted file. Anything that keeps its own connection registers with
`onCloseDb`, so the file can be swapped. Swapping it also needs the jobs process
stopped: `exclusive(() => withJobsStopped(...))`. Releases before 0.2.0 can't open an
encrypted database, so going back to one is refused until encryption is off.

## Encrypted backups

Backups can be locked without encrypting the live database: Settings → Backups →
Encrypt backups takes a passphrase (`packages/db/src/backup-crypto.ts`). Both
kinds are AES-256-GCM, written as `*.sqlite.enc`, with a key from scrypt over the
passphrase or the recovery key. The backup folder never holds an unencrypted
copy, and an encrypted database is never written out in plain to make one.

The passphrase isn't stored; the derived key is, in the database's
`app_settings` (`backup.encryption`), so nightly backups run unattended and
this machine restores them without asking. Changing the passphrase or turning
encryption off keeps the old keys, so older backups still restore here. On
another machine, restoring asks for the passphrase or recovery key. Lose it and
those backups can't be opened anywhere but the original machine.

## Test restores

Once a week (daily after a failure) the newest backup in each folder is opened,
unlocked, checked with SQLite's integrity check and counted
(`packages/db/src/backup-check.ts`). It happens in memory, or for large databases
in a scratch file that's deleted right after. A failure turns Settings → Status
red and sends a notification.

## Email

Settings → Email stores the mailbox's app password encrypted (AES-256-GCM,
keyed from the app secret) in `app_settings`; it's never sent to the browser
again. The mailbox is opened read-only over TLS. Only emails with people in
the CRM are kept, and only their headers, subject and a 200-character
snippet; bodies are read in memory for the snippet and the job-change radar,
then dropped. Disconnecting deletes the password and keeps what was logged.

## Google Contacts

Settings → Google Contacts signs in with OAuth (PKCE and a one-time `state`)
through a client the owner makes in their own Google account, and asks only for
`contacts.readonly`. The client secret and refresh token are encrypted like the
email password and never sent back to the browser. The callback needs a signed-in
session and a `state` this process handed out in the last ten minutes, so another
site can't attach its own account. Disconnecting deletes the sign-in and asks
Google to revoke it.

## Imported files

CSV, Excel, zip and WhatsApp files are opened in the browser. Zip entries are
capped at 200 MB unpacked, and only the entry that's needed is read.

## Packages

`.github/workflows/security-scan.yml` checks the lockfile against the npm
advisory list every Monday and on any pull request that changes packages. What
it finds goes into one GitHub issue that closes itself when fixed; a high or
critical hole also fails the run. `node scripts/audit-report.mjs` prints the
same report. Dependabot (`.github/dependabot.yml`) opens the updates.

Packages that arrive through another package and are stuck on an old version
there are pinned under `overrides` in `pnpm-workspace.yaml`. Remove a pin once
the scan stays clean without it.
