# Personal CRM

A self-hostable CRM for people and relationships. It runs on your own Mac
mini (or anywhere with Node or Docker), keeps everything in one SQLite file,
and works on its own or next to
[Comms](https://github.com/shifulaboratories/comms).

> "Personal CRM" is a working name. It lives in one place,
> [`packages/brand/src/index.ts`](packages/brand/src/index.ts).

**Status:** early. First-run setup, sign-in, safe upgrades, and the core
model: people, companies, notes with @mentions, important dates, how you met,
location, and a person page with a timeline. The Today screen, quick capture,
a one-command Mac mini install with nightly backups, phone access, one-click
updates and a status page. The Today screen, quick capture and import follow.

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

```bash
curl -fsSL https://raw.githubusercontent.com/byw1/personal-crm/main/scripts/mac/install.sh | bash
```

One command: it downloads its own Node, builds the latest release, installs a
service that starts the CRM when the Mac boots and restarts it if it stops,
and opens it in your browser. It offers to turn on https through Tailscale and
to keep the Mac awake. Then open **Settings** in the app for QR codes to your
phone, backups and updates. See [docs/mac-mini.md](docs/mac-mini.md).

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
pnpm dev                # http://localhost:3100
pnpm test               # uses temporary SQLite files, nothing to set up
```

In development the database is the same per-user file as in production; set
`CRM_DATA_DIR=./.data` to keep a separate one.

The tables and the rules around them are in [docs/data-model.md](docs/data-model.md).

Schema changes: edit `packages/db/src/schema`, run `pnpm db:generate`, and
bump `EXPECTED_MIGRATION_COUNT` in `packages/db/src/migrations-meta.ts`
(a test fails if you forget). Never edit or delete a shipped migration.

## License

AGPL-3.0. See [LICENSE](LICENSE).
