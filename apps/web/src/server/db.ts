import 'server-only';
import { getDb } from '@crm/db';

/** The shared database client for server code. */
export const db = () => getDb();
