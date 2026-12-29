# Personal CRM

People and relationships, on your own server. Remember who matters, when you
last talked, and what to bring up next time. It runs on a Mac you leave on
(or anywhere with Node or Docker), keeps everything in one SQLite file, and
works on its own or next to [Comms](https://github.com/shifulaboratories/comms).

> "Personal CRM" is a working name. It lives in one place,
> [`packages/brand/src/index.ts`](packages/brand/src/index.ts); the app reads
> it from there.

- **Today**: who's due for a check-in (by circle: every 2 weeks, monthly,
  quarterly), reminders, birthdays. One tap logs a touch.
- **Quick capture**: "Coffee with Sarah from Stripe, follow up in 2 weeks"
  adds Sarah, logs the touch and sets the reminder.
- **Person pages** with notes and @mentions, jobs, how you met, dates,
  relationships and things to talk about next time.
- **⌘K** for everything, keyboard shortcuts, a weekly review, smart lists.
- **Your own Claude** can plan your week, draft texts and tidy up. One click to
  connect, no API key, and it never sends anything. → [Claude](docs/claude.md)
- **Import** from Apple Contacts, Google and LinkedIn; export everything.
- **A Mac app** with nightly backups, one-click restore and updates, phone
  access over Tailscale, passkeys, and iPhone Shortcuts for Siri.

## Get started

1. **Install.** Download the `.dmg` from the
   [latest release](https://github.com/byw1/personal-crm/releases/latest)
   and drag the app to Applications. →
   [Install it on a Mac](docs/guide/install-mac.md)
2. **Look around.** On first sign-in, **Show me, with sample people** loads
   ten made-up people and a one-minute tour. Remove them in one go when
   you're done. → [First steps](docs/guide/first-steps.md)
3. **Bring your people in** from Apple Contacts, Google or LinkedIn, and put
   them in circles.
4. **Put it on your phone** with Tailscale, add it to the Home Screen, and
   set up the Siri shortcut. → [Your iPhone](docs/guide/iphone.md) or
   [Android phone](docs/guide/android.md)
5. **Check backups** go somewhere safe. →
   [Backups and restore](docs/guide/backups.md)

The whole [user guide](docs/guide/README.md) is short. Inside the app,
**Help** has the shortcuts and the same steps.

## Other ways to run it

### Docker

```bash
git clone https://github.com/byw1/personal-crm && cd personal-crm
docker compose up -d
```

Open **http://localhost:3100** and create your account. Your data is in
`./data` next to `docker-compose.yml`.

### From source

Needs Node 22 and pnpm. There is no database server: the database is one
SQLite file, created on first start.

```bash
pnpm install && pnpm build
pnpm start
```

### Mac mini without the app

A one-command install runs it as a background service from boot. See
[docs/mac-mini.md](docs/mac-mini.md).

## Your data

Everything lives in one folder:

- macOS: `~/Library/Application Support/personal-crm/`
- Linux: `~/.local/share/personal-crm/`
- Docker: `./data` (mounted at `/data`)

It holds `crm.sqlite` (the whole CRM) and `backups/`. To move the CRM to
another machine, stop it and copy the folder. If you turned encryption on, the
new machine asks for your recovery key the first time it starts.

A backup runs every night (pick the folder, such as an external drive or
iCloud Drive, in Settings → Backups), and any backup restores with one click. A
second folder keeps a copy somewhere else too, and once a week the newest backup
is restored to a scratch copy to prove it works. The same page can encrypt the
whole database: see [docs/security.md](docs/security.md#encrypted-data).

## Configuration

Nothing is required. Everything else is set inside the app. New optional
features ship switched off.

| Variable                | Default                  | What it does                                                                            |
| ----------------------- | ------------------------ | --------------------------------------------------------------------------------------- |
| `CRM_DATA_DIR`          | see "Your data"          | Folder for the database and its backups                                                 |
| `CRM_DATABASE_PATH`     | `<data>/crm.sqlite`      | The database file, if it should live somewhere else                                     |
| `PORT`                  | `3100`                   | Port to listen on (3100, so it sits next to Comms on 3000)                              |
| `APP_URL`               | derived                  | Public URL, when it can't be worked out from the request                                |
| `APP_SECRET`            | generated                | Overrides the secret generated and stored on first boot                                 |
| `CRM_BACKUP_DIR`        | `<data>/backups`         | Where backups go, e.g. an external drive                                                |
| `CRM_DATABASE_KEY`      | none                     | Recovery key of an encrypted database. Needed in Docker; elsewhere the machine keeps it |
| `CRM_DATABASE_KEY_FILE` | none                     | A file holding that key instead, such as a Docker secret                                |
| `CRM_KEY_DIR`           | `~/.config/personal-crm` | Keep the machine's copy of the key in a file here, never in the Keychain                |
| `CRM_UNLOCK_PAGE`       | on                       | `0`: stop when the key is missing, instead of showing a page that asks for it           |

## Updating

**Settings → Updates** lists every version and moves to any of them, newer or
older, keeping your data. You can skip versions: the new version backs up, applies every pending
change in one transaction, and only then serves. See
[docs/updating.md](docs/updating.md), and [CHANGELOG.md](CHANGELOG.md) for what
changed. Releases are made with one button: [docs/versioning.md](docs/versioning.md).

## Health and version

`GET /api/health` returns the version, and whether the database is on this
build's schema (`ok`), behind (`behind`: the upgrade didn't run) or ahead
(`ahead`: a newer release upgraded it). No sign-in needed.

## Development

```bash
pnpm install
pnpm build              # packages first, then the web app
pnpm dev                # builds the packages, migrates, http://localhost:3100
pnpm test               # uses temporary SQLite files, nothing to set up
pnpm e2e                # browser tests; run `pnpm build` first
```

`pnpm e2e` (Playwright) starts two servers, each on an empty database under
`e2e/.data/`: one for a desktop browser and one at iPhone size. Each goes
through first-run setup, then the specs in `e2e/` import contacts, add people,
write notes, log touches, use Today, the weekly review, reminders, ⌘K, the
trash and export. CI runs them on every pull request; on a failure the run
keeps a report with screenshots and traces. `pnpm exec playwright test --ui`
is the easiest way to watch or debug one. A first run needs
`pnpm exec playwright install chromium`.

In development the database is the same per-user file as in production; set
`CRM_DATA_DIR=./.data` to keep a separate one.

The tables and the rules around them are in [docs/data-model.md](docs/data-model.md).

Schema changes: edit `packages/db/src/schema`, run `pnpm db:generate`, and
bump `EXPECTED_MIGRATION_COUNT` in `packages/db/src/migrations-meta.ts`
(a test fails if you forget). Never edit or delete a shipped migration.
Add its undo in `packages/db/migrations/down/` ([why](docs/versioning.md#changing-the-database)).

## License

AGPL-3.0. See [LICENSE](LICENSE).
