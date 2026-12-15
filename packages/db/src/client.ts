import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { BRAND } from '@crm/brand';
import * as schema from './schema/index.js';

export type Database = NodePgDatabase<typeof schema>;

let pool: pg.Pool | undefined;
let dbInstance: Database | undefined;

/** A lazily created, pooled Drizzle client shared by everything in the process. */
export function getDb(connectionString = process.env.DATABASE_URL): Database {
  if (dbInstance) return dbInstance;
  if (!connectionString) {
    throw new Error(`DATABASE_URL is not set. ${BRAND.name} cannot connect to Postgres.`);
  }
  pool = new pg.Pool({
    connectionString,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    statement_timeout: 30_000,
  });
  dbInstance = drizzle(pool, { schema, casing: 'snake_case' });
  return dbInstance;
}

export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
  dbInstance = undefined;
}

export { schema };
