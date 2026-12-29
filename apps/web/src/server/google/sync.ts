/**
 * Google Contacts → the CRM, one way. Reads the whole address book each time
 * (a page per thousand people), hands it to the same matching as Apple
 * Contacts, then does what Settings says with what came of it. Nothing is
 * written to Google, and nothing is deleted here because it left Google.
 */
import { and, eq, inArray, syncSuggestions, type Database } from '@crm/db';
import {
  acceptSuggestion,
  GOOGLE_SOURCE,
  syncContacts,
  type SuggestionKind,
  type Suggestion,
} from '../model/sync';
import { InputError } from '../model/mutations';
import {
  accessToken,
  fromGooglePerson,
  readGoogleContacts,
  SignInExpired,
  type GoogleBook,
} from './api';
import {
  googleClient,
  GoogleError,
  googleState,
  markExpired,
  refreshToken,
  saveGoogleLabels,
  saveGoogleRun,
  type GoogleRun,
} from './settings';

/** Take what was read from Google. Split from the fetching so it can be tested alone. */
export function applyGoogleBook(
  db: Database,
  book: GoogleBook,
): Pick<GoogleRun, 'seen' | 'added' | 'filled' | 'pending'> {
  const s = googleState(db);
  const labels = new Map(book.labels.map((l) => [l.id, l.name]));
  // A label deleted in Google means nobody has it, not everybody.
  const contacts = book.people
    .filter(
      (p) =>
        !s.label ||
        p.memberships?.some((m) => m.contactGroupMembership?.contactGroupResourceName === s.label),
    )
    .flatMap((p) => fromGooglePerson(p, labels) ?? []);
  const { seen } = syncContacts(db, GOOGLE_SOURCE, contacts, { complete: true });
  saveGoogleLabels(db, book.labels);

  const pending = (kind: SuggestionKind) =>
    db
      .select({ id: syncSuggestions.id, payload: syncSuggestions.payload })
      .from(syncSuggestions)
      .where(
        and(
          eq(syncSuggestions.source, GOOGLE_SOURCE),
          eq(syncSuggestions.status, 'pending'),
          eq(syncSuggestions.kind, kind),
        ),
      )
      .all();
  const accept = (ids: string[]) => {
    let n = 0;
    for (const id of ids) {
      try {
        if (acceptSuggestion(db, id)) n++;
      } catch (err) {
        if (!(err instanceof InputError)) throw err;
      }
    }
    return n;
  };

  // A shared name isn't proof it's them, so those always wait for the owner.
  const filled = s.autoFill
    ? accept(
        pending('contact_update')
          .filter((p) => !(p.payload as Suggestion['payload']).sameNameOnly)
          .map((p) => p.id),
      )
    : 0;
  const fresh = pending('contact_new').map((p) => p.id);
  let added = 0;
  if (s.newPeople === 'add') added = accept(fresh);
  else if (s.newPeople === 'ignore')
    for (let i = 0; i < fresh.length; i += 500)
      db.delete(syncSuggestions)
        .where(inArray(syncSuggestions.id, fresh.slice(i, i + 500)))
        .run();
  return {
    seen,
    added,
    filled,
    pending: pending('contact_new').length + pending('contact_update').length,
  };
}

/** Drop what's waiting on Suggestions from Google, when it's disconnected. */
export function dropGoogleSuggestions(db: Database): void {
  db.delete(syncSuggestions)
    .where(and(eq(syncSuggestions.source, GOOGLE_SOURCE), eq(syncSuggestions.status, 'pending')))
    .run();
}

/** One sync, start to finish. Never throws; the result says what went wrong. */
export async function syncGoogle(db: Database, appSecret: string): Promise<GoogleRun> {
  const at = new Date().toISOString();
  let run: GoogleRun;
  try {
    const client = googleClient(db, appSecret);
    const refresh = refreshToken(db, appSecret);
    if (!client || !refresh) throw new GoogleError('Connect your Google account first.');
    const book = await readGoogleContacts(await accessToken(client, refresh));
    // Disconnected while it was reading: leave it be.
    if (refreshToken(db, appSecret) !== refresh) throw new GoogleError('Disconnected.');
    run = { at, ok: true, ...applyGoogleBook(db, book) };
  } catch (err) {
    if (!(err instanceof GoogleError)) console.error('[google] sync error:', err);
    if (err instanceof SignInExpired) markExpired(db);
    const error = err instanceof GoogleError ? err.message : 'Something went wrong. Try again.';
    run = { at, ok: false, error, seen: 0, added: 0, filled: 0, pending: 0 };
  }
  if (googleState(db).connected) saveGoogleRun(db, run);
  // Disconnected while this was saving: what it left on Suggestions goes too.
  else dropGoogleSuggestions(db);
  return run;
}
