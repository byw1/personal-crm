export { getDb, closeDb, schema, type Database } from './client.js';
export { ensureAppSecret } from './secret.js';
export { APP_VERSION, PACKAGE_VERSION, compareVersions } from './version.js';
export { upgradeStatus, type UpgradeStatus } from './status.js';
export { EXPECTED_MIGRATION_COUNT } from './migrations-meta.js';
export * as tables from './schema/index.js';
export * from './schema/index.js';

// Re-export drizzle-orm query helpers so consumers don't need a direct dep.
export {
  eq,
  ne,
  and,
  or,
  not,
  inArray,
  isNull,
  isNotNull,
  gt,
  gte,
  lt,
  lte,
  ilike,
  desc,
  asc,
  sql,
  count,
} from 'drizzle-orm';
