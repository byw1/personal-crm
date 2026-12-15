import { defineConfig } from 'drizzle-kit';

// `generate` only reads the schema and never opens the database.
export default defineConfig({
  // The compiled schema (ESM with .js specifiers) loads without TS path
  // resolution. `pnpm db:generate` builds first.
  schema: './dist/schema/index.js',
  out: './migrations',
  dialect: 'sqlite',
  casing: 'snake_case',
  verbose: true,
  strict: true,
});
