# Versions

How the CRM is numbered, released, and moved between versions in both
directions. For the person using it, see [updating.md](updating.md).

## What a number promises

| Change                | When                          | Database                                | Going back                                     |
| --------------------- | ----------------------------- | --------------------------------------- | ---------------------------------------------- |
| **patch** 0.2.0→0.2.1 | Fixes                         | Doesn't change                          | Always, and nothing is removed                 |
| **minor** 0.2.1→0.3.0 | New things                    | May change; every change ships its undo | Always; only what the new features stored goes |
| **major** 0.3.0→1.0.0 | A change that can't be undone | Changes for good                        | Only by restoring the pre-upgrade backup       |

`scripts/release.mjs` refuses a number that breaks its promise: a patch with a
new migration in it, or a minor with one that can't be undone.

## Releasing

1. While working, add a line under **Unreleased** in
   [CHANGELOG.md](../CHANGELOG.md) for anything a person would notice.
2. On GitHub: **Actions → Release → Run workflow**, pick patch, minor or major.

That's all. The workflow writes the number everywhere, moves the notes under
it, commits, tags, and starts the Mac app and server image builds. The release
is a draft until both Mac downloads are attached, then it publishes itself and
shows up in everyone's **Settings → Updates**. If GitHub has no Mac free, the workflow keeps trying for a few hours. If a Mac build really fails, it goes red with a link; nobody sees the release until it works.

- The very first release uses the number already in `package.json`.
- If nothing is under Unreleased, the titles of the merged pull requests are used.
- An exact version with a dash, such as `1.0.0-rc.1`, is a test version. Only
  people already on a test version are shown it.
- The iPhone app and browser extension have their own numbers, because their
  stores release on their own schedule.

## Changing the database

Every migration comes with its undo, in `packages/db/migrations/down/`, with
the same file name:

```sql
-- loses: Gift history.
DROP TABLE `gifts`;
```

- The first line is shown to the person before they go back. Write what they
  would miss, or `-- loses: nothing`.
- It must leave exactly the schema from before the migration. A test applies
  and undoes each one and compares, and fails if the file is missing.
- If it can't be undone (two columns merged, rows thrown away), write
  `-- irreversible: ` and why, and release a major version. Better: add the new
  shape now, and remove the old one a version later.
- Tables and rows only. `ATTACH`, `PRAGMA` and the like are refused.

Migrations before `0010` have no undo: they were all in the first release, so
there is nothing before them to go back to.

## How going back works

An old build can't know about changes made after it. So the newer build stores
each undo **in the database** (`__crm_undo`) when it upgrades it. When an older
build starts on that database, it:

1. checks that someone chose this version (below),
2. takes a backup,
3. runs the stored undos, newest first, in one transaction, and checks that
   exactly its own migrations remain,
4. serves.

If anything fails, the transaction rolls back and the database is unchanged.

**Encrypted data stops at 0.2.0.** Older releases can't open an encrypted
database, so the version list, the Mac app and `crmctl` refuse to go back past
0.2.0 (`ENCRYPTION_SINCE`) until encryption is turned off in Settings → Backups.

**Someone has to have chosen it.** Starting an old build by accident, from a
stale Docker image or a second copy sharing the data folder, changes nothing: it
refuses to start and says why. Choosing a version in Settings, in the Mac app or
with `crmctl use` leaves `update/allow-downgrade.json` in the data folder. It
names one version and works once. `CRM_ALLOW_DOWNGRADE=1` does the same by hand.

| Piece                                         | Where                                                |
| --------------------------------------------- | ---------------------------------------------------- |
| Undo, plan and permission                     | `packages/db/src/downgrade.ts`                       |
| Running it at start-up                        | `packages/db/src/upgrade.ts`                         |
| The version list, and what going back removes | `apps/web/src/server/ops/versions.ts`                |
| Doing the switch                              | `scripts/mac/crmctl.mjs`, `apps/mac/…/Updater.swift` |
| Numbers and notes                             | `scripts/release.mjs`                                |

CI also runs `scripts/version-roundtrip.mjs` on every pull request: the last
release fills a database, this code upgrades it, the last release takes it back,
and every row must match.

## Copying this to another project

The pieces are separate, so take what the project needs:

1. **Numbers and notes** (any project). Copy `scripts/release.mjs`, edit
   `CONFIG` at the top (which files hold the version, where the migrations are,
   or `null` for none), add a `CHANGELOG.md` with an `## Unreleased` heading, and
   copy `.github/workflows/release.yml`. Change its last step to start that
   project's own builds; with none, drop `--draft` and that step.
2. **A version people can see.** One constant the app reports in its health
   check, a test that it matches `package.json`, and a page listing GitHub
   releases (`versions.ts`).
3. **Going back with the data** (projects that keep a database). Copy
   `downgrade.ts` and the `goBack` part of `upgrade.ts`, add the `down/` folder
   and its test. It assumes Drizzle migrations and SQLite. Postgres can do the
   same, since it also changes tables inside a transaction; swap the backup step
   and the write lock.
4. **Do it before the first release if you can.** A version can only be gone
   back to if it already had step 3 in it.
