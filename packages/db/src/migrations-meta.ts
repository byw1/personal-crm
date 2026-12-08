/**
 * How many migrations this build ships.
 *
 * The health endpoint compares it with the rows in `drizzle.__drizzle_migrations`
 * to answer "is this database on this build's schema", which catches a deploy
 * whose migrate step didn't run. Hardcoded because the web app bundles this
 * package's code, not its files; `migrations-meta.test.ts` fails CI if it
 * drifts from `migrations/meta/_journal.json`.
 */
export const EXPECTED_MIGRATION_COUNT = 1;
