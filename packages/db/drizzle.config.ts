import { defineConfig } from 'drizzle-kit';

// `generate` only reads the schema and never connects, so a placeholder URL is
// fine when DATABASE_URL is absent.
const url = process.env.DATABASE_URL ?? 'postgresql://localhost:5432/crm';

export default defineConfig({
  // The compiled schema (ESM with .js specifiers) loads without TS path
  // resolution. `pnpm db:generate` builds first.
  schema: './dist/schema/index.js',
  out: './migrations',
  dialect: 'postgresql',
  dbCredentials: { url },
  casing: 'snake_case',
  verbose: true,
  strict: true,
});
