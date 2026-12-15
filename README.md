# Personal CRM

A self-hostable CRM for people and relationships. It runs on a Mac mini, in
Docker or on Railway, and works on its own or next to
[Comms](https://github.com/shifulaboratories/comms).

> "Personal CRM" is a working name. It lives in one place,
> [`packages/brand/src/index.ts`](packages/brand/src/index.ts).

**Status:** early. This is the foundation: first-run setup, sign-in, safe
upgrades and the deploy targets. People, companies, the timeline, reminders,
search, the API and the Comms connection follow in small releases.

## Run it

### Docker

```bash
git clone https://github.com/byw1/personal-crm && cd personal-crm
docker compose up -d
```

Open **http://localhost:3100** and create your account.

### Railway

Create a project with a Postgres database and a service from this repo (or
the image `ghcr.io/byw1/personal-crm`). Set one variable on the service:
`DATABASE_URL=${{Postgres.DATABASE_URL}}`. `railway.json` runs the database
upgrade before each deploy.

### From source

Needs Node 22, pnpm and Postgres 14 or newer.

```bash
pnpm install && pnpm build
DATABASE_URL=postgresql://localhost:5432/crm pnpm start
```

### Mac mini

A menu bar app with a one-file installer, like Comms for Mac, is on the way.
Until then, use Docker or run from source with a launch agent.

## Configuration

Only `DATABASE_URL` is required. Everything else is set inside the app. New
optional features ship switched off.

| Variable         | Default    | What it does                                               |
| ---------------- | ---------- | ---------------------------------------------------------- |
| `DATABASE_URL`   | (required) | Postgres connection string                                 |
| `PORT`           | `3100`     | Port to listen on (3100, so it sits next to Comms on 3000) |
| `APP_URL`        | derived    | Public URL, when it can't be worked out from the request   |
| `APP_SECRET`     | generated  | Overrides the secret generated and stored on first boot    |
| `CRM_BACKUP_DIR` | unset      | Folder for a `pg_dump` before each upgrade (see Updating)  |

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
TEST_DATABASE_URL=postgresql://localhost:5432/crm_test pnpm test
```

`TEST_DATABASE_URL` points at a throwaway database: the upgrade tests drop
and recreate its schemas. Without it those tests are skipped.

Schema changes: edit `packages/db/src/schema`, run `pnpm db:generate`, and
bump `EXPECTED_MIGRATION_COUNT` in `packages/db/src/migrations-meta.ts`
(a test fails if you forget). Never edit or delete a shipped migration.

## License

AGPL-3.0. See [LICENSE](LICENSE).
