# Updating

Every way of running the app updates the same way: the new version starts,
upgrades the database, then serves. There is no separate migrate step, and
you can skip versions. Going from 0.1 straight to 0.9 is the same as taking
every release in between.

On the first start of a new version:

1. **Backup.** Where `CRM_BACKUP_DIR` is set and `pg_dump` is available, a
   `pg_dump` is written there first. `docker compose` sets it to `./backups`.
   The last five are kept (`CRM_BACKUP_KEEP`).
2. **Every pending database change, in order, all or nothing.** They run in
   one transaction. If any step fails, the database is rolled back to exactly
   where it was, the error is logged, and the old version keeps working.
3. **One at a time.** A Postgres advisory lock stops two copies starting
   together from racing.

If a newer release already upgraded the database, an older one refuses to
start rather than run against changes it doesn't understand. To go back on
purpose, restore the backup taken before the upgrade.

## Docker

```bash
docker compose pull && docker compose up -d
```

To stay on one release line, put `CRM_TAG=0.2` (newest 0.2.x) or
`CRM_TAG=0.2.1` (exactly that) in a `.env` file next to `docker-compose.yml`.
Images are published at `ghcr.io/byw1/personal-crm` for Intel and ARM.

## Railway

**Image-based service** (source `ghcr.io/byw1/personal-crm`): Settings →
Source → Configure Auto Updates, pick **Minor and patch** and a maintenance
window. The pre-deploy command upgrades the database first; if that fails,
Railway keeps the previous deployment running.

**Repo-based service**: redeploy when a release lands, or sync your fork.

## From source

```bash
git pull && pnpm install && pnpm build && pnpm start
```

## If an upgrade fails

Nothing was changed: the database is still on the old version. The log says
which change failed and why, and `GET /api/health` shows the last upgrade's
result. To roll back completely after a successful upgrade, restore its
backup, then run the previous version:

```bash
pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" backups/personal-crm-0.1.0-to-0.2.0-….dump
```

## Settings

| Variable              | Default | What it does                                                  |
| --------------------- | ------- | ------------------------------------------------------------- |
| `CRM_BACKUP_DIR`      | unset   | Folder for a `pg_dump` before each upgrade. Unset: no backup. |
| `CRM_BACKUP_KEEP`     | `5`     | How many backups to keep.                                     |
| `CRM_PG_DUMP`         | PATH    | Path to `pg_dump`.                                            |
| `CRM_ALLOW_DOWNGRADE` | unset   | `1` runs an older release against a newer database. Risky.    |
| `CRM_TAG`             | latest  | Docker image tag for `docker compose`.                        |
