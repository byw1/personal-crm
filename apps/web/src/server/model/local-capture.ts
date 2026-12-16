/**
 * Quick capture from the Mac app's ⌥Space panel: the same reading and saving
 * as the Capture box in the app (`./capture.ts`), shaped for a small native
 * panel. The preview is what gets saved: saving reads the line the same way.
 */
import { fullName, todayIn, parseCapture } from '@crm/core/shared';
import { inArray, people, type Database } from '@crm/db';
import {
  commitCapture,
  resolveCapture,
  type CaptureCandidate,
  type CapturePerson,
} from './capture';
import { InputError } from './mutations';

const KIND_LABEL: Record<string, string> = {
  meet: 'Met',
  call: 'Called',
  text: 'Texted',
  video: 'Video call',
  email: 'Emailed',
};

const KIND_PHRASE: Record<string, string> = {
  meet: 'Logged a meeting with',
  call: 'Logged a call with',
  text: 'Logged a text with',
  video: 'Logged a video call with',
  email: 'Logged an email with',
};

export interface LocalCaptureName {
  /** As typed. */
  text: string;
  firstName: string;
  lastName: string | null;
  /** The best guess; null means they'd be added as someone new. */
  pick: CaptureCandidate | null;
  candidates: CaptureCandidate[];
  ambiguous: boolean;
}

export interface LocalCapturePreview {
  /** "Met", "Called"… or "Note" when the line doesn't say. */
  label: string;
  kind: string | null;
  followUp: { dueOn: string; title: string | null } | null;
  names: LocalCaptureName[];
  /** Ready to save: someone is named. */
  ready: boolean;
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 4000) : '');

export function localCapturePreview(
  db: Database,
  raw: unknown,
  today = todayIn(),
): LocalCapturePreview {
  const line = text(raw);
  const res = resolveCapture(db, parseCapture(line, today));
  const names = res.names.map((n) => ({
    text: n.text,
    firstName: n.firstName,
    lastName: n.lastName,
    pick: n.candidates.find((c) => c.id === n.pick) ?? null,
    candidates: n.candidates,
    ambiguous: n.ambiguous,
  }));
  return {
    label: res.parsed.kind ? (KIND_LABEL[res.parsed.kind] ?? 'Note') : 'Note',
    kind: res.parsed.kind,
    followUp: res.parsed.followUp,
    names,
    ready: names.length > 0,
  };
}

/** `people` from the panel: `{ id }` for someone picked, `{ firstName, lastName }` to add. */
function checkPeople(raw: unknown): CapturePerson[] | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) throw new InputError('Send people as a list.');
  return raw.slice(0, 20).map((p): CapturePerson => {
    const o = (p ?? {}) as Record<string, unknown>;
    if (typeof o.id === 'string' && o.id) return { id: o.id };
    const first = text(o.firstName).slice(0, 100);
    if (!first) throw new InputError('Each new person needs a first name.');
    const last = text(o.lastName).slice(0, 100);
    return { firstName: first, lastName: last || null };
  });
}

export function localCaptureSave(
  db: Database,
  rawText: unknown,
  rawPeople: unknown,
  today = todayIn(),
) {
  const line = text(rawText);
  if (!line) throw new InputError('Type what happened first.');
  const parsed = parseCapture(line, today);
  let chosen = checkPeople(rawPeople);
  if (!chosen) {
    const res = resolveCapture(db, parsed);
    chosen = res.names.map((n) =>
      n.pick ? { id: n.pick } : { firstName: n.firstName, lastName: n.lastName },
    );
  }
  const result = commitCapture(db, { ...parsed, people: chosen });
  const rows = db
    .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
    .from(people)
    .where(inArray(people.id, result.personIds))
    .all();
  const who = result.personIds.map((id) => {
    const r = rows.find((x) => x.id === id);
    return r ? fullName(r) : 'them';
  });
  const list =
    who.length <= 2 ? who.join(' and ') : `${who.slice(0, -1).join(', ')} and ${who.at(-1)}`;
  let summary = parsed.kind
    ? `${KIND_PHRASE[parsed.kind] ?? 'Logged a touch with'} ${list}.`
    : `Saved a note about ${list}.`;
  if (result.created.length) {
    summary += ` Added ${result.created.length === 1 ? 'a new person' : `${result.created.length} new people`}.`;
  }
  if (result.reminderId && parsed.followUp) summary += ` Follow-up on ${parsed.followUp.dueOn}.`;
  return {
    ...result,
    summary,
    url: result.personIds.length === 1 ? `/people/${result.personIds[0]}` : '/',
  };
}
