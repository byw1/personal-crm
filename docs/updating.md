# Updating

Every way of running the app updates the same way: the new version starts,
upgrades the database, then serves. There is no separate migrate step, and
you can skip versions. Going from 0.1 straight to 0.9 is the same as taking
every release in between.

On the first start of a new version:

1. **Backup.** The database file is copied to the backup folder
   (`<data>/backups` unless `CRM_BACKUP_DIR` says otherwise) using SQLite's
   online backup, so the copy is consistent. The last five pre-upgrade
   backups are kept (`CRM_BACKUP_KEEP`).
2. **Every pending database change, in order, all or nothing.** They run in
   one transaction. If any step fails, the database is rolled back to exactly
   where it was, the error is logged, and the old version keeps working.
3. **One at a time.** The upgrade holds SQLite's write lock, so two copies
   starting together take turns.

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

## From source

```bash
git pull && pnpm install && pnpm build && pnpm start
```

## If an upgrade fails

Nothing was changed: the database is still on the old version. The log says
which change failed and why, and `GET /api/health` shows the last upgrade's
result.

## Restoring a backup

A backup is an ordinary SQLite file. To restore one:

1. Stop the app.
2. Copy the backup over `crm.sqlite` in the data folder, and delete
   `crm.sqlite-wal` and `crm.sqlite-shm` next to it if they exist.
3. Start the version that wrote the backup (its name says which:
   `personal-crm-0.1.0-to-0.2.0-….sqlite` was taken by 0.2.0 from a 0.1.0
   database, so start 0.1.0).

## Settings

| Variable                    | Default          | What it does                                                   |
| --------------------------- | ---------------- | -------------------------------------------------------------- |
| `CRM_BACKUP_DIR`            | `<data>/backups` | Where backups go.                                              |
| `CRM_BACKUP_KEEP`           | `5`              | How many pre-upgrade backups to keep.                          |
| `CRM_BACKUP_BEFORE_UPGRADE` | on               | `0` skips the pre-upgrade backup (a failure still rolls back). |
| `CRM_ALLOW_DOWNGRADE`       | unset            | `1` runs an older release against a newer database. Risky.     |
| `CRM_TAG`                   | latest           | Docker image tag for `docker compose`.                         |
