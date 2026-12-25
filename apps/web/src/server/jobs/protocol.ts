import type { LoggedError } from '../ops/errors';
import type { JobName } from './tasks';

/** What the web server sends the jobs process. */
export type ToJobs =
  | { type: 'run'; id: number; job: JobName }
  | { type: 'ping' }
  /** Finish the backup in hand, let go of the database and exit. */
  | { type: 'stop' };

/** What it answers. */
export type FromJobs =
  | { type: 'ready' }
  | { type: 'pong' }
  | { type: 'done'; id: number; result: unknown }
  | { type: 'failed'; id: number; error: string }
  /** Something it logged as an error, for Settings → Status. */
  | { type: 'error'; error: LoggedError };
