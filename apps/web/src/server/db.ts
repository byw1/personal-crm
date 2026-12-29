import 'server-only';
import { getDb, type Database } from '@crm/db';
import { loadRegion } from './model/region';

let ready: Database | null = null;

/** The shared database client for server code. */
export const db = () => {
  const d = getDb();
  // The first use, or a new file after a restore: dates and phone numbers
  // follow the country saved in it.
  if (d !== ready) {
    loadRegion(d);
    ready = d;
  }
  return d;
};
