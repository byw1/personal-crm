# Personal CRM

A self-hostable CRM for people and relationships. It runs on your own Mac
mini (or anywhere with Node or Docker), keeps everything in one SQLite file,
and works on its own or next to
[Comms](https://github.com/shifulaboratories/comms).

> "Personal CRM" is a working name. It lives in one place,
> [`packages/brand/src/index.ts`](packages/brand/src/index.ts).

**Status:** early. First-run setup, sign-in with passkeys, safe upgrades, and
the core model: people, companies, notes with @mentions, important dates, how
you met, location, and a person page with a timeline. The Today screen and
weekly review, quick capture, import and duplicate cleanup, a ⌘K palette, and
a Mac app (.dmg) for a Mac mini with nightly backups, phone access, one-click
updates and a status page.

## Run it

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

### Mac mini (recommended)

Download **Personal CRM for Mac** (`.dmg`) from the
[latest release](https://github.com/byw1/personal-crm/releases/latest) and
drag it to Applications. It has everything inside it. A short welcome sets up
backups, start at login, keeping the Mac awake and your phone (with a QR
code); then it lives in the menu bar, restarts the CRM if it stops, backs up
every night and updates itself, putting the old version back if an update
fails. Until it is signed, open it the first time with right-click → Open.

Prefer a headless service that starts at boot? There is a one-command install
too. See [docs/mac-mini.md](docs/mac-mini.md) for both.

## Your data

Everything lives in one folder:

- macOS: `~/Library/Application Support/personal-crm/`
- Linux: `~/.local/share/personal-crm/`
- Docker: `./data` (mounted at `/data`)

It holds `crm.sqlite` (the whole CRM) and `backups/`. To move the CRM to
another machine, stop it and copy the folder.

A backup runs every night (pick the folder, such as an external drive or
iCloud Drive, in Settings → Backups), and any backup restores with one click.

## Configuration

Nothing is required. Everything else is set inside the app. New optional
features ship switched off.

| Variable            | Default             | What it does                                               |
| ------------------- | ------------------- | ---------------------------------------------------------- |
| `CRM_DATA_DIR`      | see "Your data"     | Folder for the database and its backups                    |
| `CRM_DATABASE_PATH` | `<data>/crm.sqlite` | The database file, if it should live somewhere else        |
| `PORT`              | `3100`              | Port to listen on (3100, so it sits next to Comms on 3000) |
| `APP_URL`           | derived             | Public URL, when it can't be worked out from the request   |
| `APP_SECRET`        | generated           | Overrides the secret generated and stored on first boot    |
| `CRM_BACKUP_DIR`    | `<data>/backups`    | Where backups go, e.g. an external drive                   |

## Updating

You can skip versions: the new version backs up, applies every pending
change in one transaction, and only then serves. See
[docs/updating.md](docs/updating.md).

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

## License

AGPL-3.0. See [LICENSE](LICENSE).
