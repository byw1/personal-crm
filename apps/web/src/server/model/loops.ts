/**
 * Open loops: promises found in notes and touch logs, kept until you turn
 * them into a reminder or wave them off. The text rules (`findLoops` in
 * @crm/core) run over anything new each time Today loads and every night;
 * What Claude finds over MCP (`add_open_loop`) is saved here the same way.
 */
import {
  and,
  desc,
  eq,
  getSetting,
  gt,
  isNull,
  notes,
  openLoops,
  people,
  reminders,
  setSetting,
  touchPeople,
  touches,
  type Database,
} from '@crm/db';
import { addDays, findLoops, fullName, loopKey } from '@crm/core/shared';
import { addReminder, InputError } from './mutations';

const SCANNED_KEY = 'loops.scanned_at';
/** On the first scan, look back this far; older promises are history. */
const FIRST_SCAN_DAYS = 30;

export interface LoopCandidate {
  sourceKind: 'note' | 'touch';
  sourceId: string;
  personId: string | null;
  title: string;
  quote: string;
  dueOn: string | null;
  foundBy: 'rules' | 'ai';
}

/** Save loops, skipping any already known (by source and task). Returns how many were new. */
export function saveLoops(db: Database, found: LoopCandidate[]): number {
  let added = 0;
  for (const f of found) {
    const res = db
      .insert(openLoops)
      .values({
        personId: f.personId,
        sourceKind: f.sourceKind,
        sourceId: f.sourceId,
        key: loopKey(f.sourceId, f.title),
        title: f.title.slice(0, 200),
        quote: f.quote.slice(0, 400),
        dueOn: f.dueOn,
        foundBy: f.foundBy,
      })
      .onConflictDoNothing({ target: openLoops.key })
      .run();
    added += res.changes;
  }
  return added;
}

/**
 * Read notes and touch logs written since the last scan for promises. Cheap
 * when nothing is new (two indexed queries), so Today runs it on each load.
 */
export function scanOpenLoops(db: Database, now: Date, today: string): number {
  const last = getSetting<number>(db, SCANNED_KEY);
  const since = new Date(last ?? now.getTime() - FIRST_SCAN_DAYS * 864e5);
  const found: LoopCandidate[] = [];

  const noteRows = db
    .select({ id: notes.id, body: notes.body, personId: notes.personId, p: people })
    .from(notes)
    .leftJoin(people, eq(people.id, notes.personId))
    .where(and(isNull(notes.deletedAt), gt(notes.updatedAt, since)))
    .limit(500)
    .all();
  for (const n of noteRows) {
    for (const l of findLoops(n.body, today, n.p ? n.p.nickname || n.p.firstName : null)) {
      found.push({
        sourceKind: 'note',
        sourceId: n.id,
        personId: n.personId,
        ...l,
        foundBy: 'rules',
      });
    }
  }

  const touchRows = db
    .select({ id: touches.id, body: touches.body })
    .from(touches)
    .where(and(isNull(touches.deletedAt), gt(touches.updatedAt, since)))
    .limit(500)
    .all()
    .filter((t) => t.body);
  for (const t of touchRows) {
    const who = db
      .select({ p: people })
      .from(touchPeople)
      .innerJoin(people, eq(people.id, touchPeople.personId))
      .where(eq(touchPeople.touchId, t.id))
      .all();
    // Only fill in a name when the touch was with one person.
    const one = who.length === 1 ? who[0]!.p : null;
    for (const l of findLoops(t.body!, today, one ? one.nickname || one.firstName : null)) {
      found.push({
        sourceKind: 'touch',
        sourceId: t.id,
        personId: one?.id ?? who[0]?.p.id ?? null,
        ...l,
        foundBy: 'rules',
      });
    }
  }
  const added = found.length ? saveLoops(db, found) : 0;
  setSetting(db, SCANNED_KEY, now.getTime());
  return added;
}

export interface OpenLoop {
  id: string;
  title: string;
  quote: string;
  dueOn: string | null;
  foundBy: 'rules' | 'ai';
  sourceKind: 'note' | 'touch';
  createdAt: Date;
  person: { id: string; name: string; firstName: string } | null;
}

/** Open loops, those with a day first (soonest first), then newest. */
export function listOpenLoops(
  db: Database,
  opts: { personId?: string; limit?: number } = {},
): OpenLoop[] {
  const rows = db
    .select({ l: openLoops, p: people })
    .from(openLoops)
    .leftJoin(people, eq(people.id, openLoops.personId))
    .where(
      and(
        eq(openLoops.status, 'open'),
        opts.personId ? eq(openLoops.personId, opts.personId) : undefined,
      ),
    )
    .orderBy(desc(openLoops.createdAt))
    .all()
    .filter(({ p }) => !p || (!p.deletedAt && !p.archivedAt));
  const out = rows.map(({ l, p }): OpenLoop => ({
    id: l.id,
    title: l.title,
    quote: l.quote,
    dueOn: l.dueOn,
    foundBy: l.foundBy,
    sourceKind: l.sourceKind,
    createdAt: l.createdAt,
    person: p ? { id: p.id, name: fullName(p), firstName: p.nickname || p.firstName } : null,
  }));
  out.sort((a, b) => {
    if (a.dueOn && b.dueOn) return a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : 0;
    if (a.dueOn) return -1;
    if (b.dueOn) return 1;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
  return opts.limit ? out.slice(0, opts.limit) : out;
}

/** The day "Remind me" defaults to: the promised day, else three days out. */
export function defaultLoopDay(loop: { dueOn: string | null }, today: string): string {
  return loop.dueOn && loop.dueOn > today ? loop.dueOn : addDays(today, loop.dueOn ? 0 : 3);
}

/** Turn a loop into a reminder. Returns the reminder id. */
export function remindLoop(db: Database, id: string, dueOn: string): string {
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const l = t.select().from(openLoops).where(eq(openLoops.id, id)).get();
    if (!l || l.status !== 'open') throw new InputError('That one is already handled.');
    const reminderId = addReminder(t, { personId: l.personId, title: l.title, dueOn });
    t.update(openLoops)
      .set({ status: 'reminded', reminderId, resolvedAt: new Date() })
      .where(eq(openLoops.id, id))
      .run();
    return reminderId;
  });
}

/** Mark a loop done or "not a promise". */
export function resolveLoop(db: Database, id: string, status: 'done' | 'dismissed'): void {
  db.update(openLoops)
    .set({ status, resolvedAt: new Date() })
    .where(and(eq(openLoops.id, id), eq(openLoops.status, 'open')))
    .run();
}

/** Put a loop back (Undo). A reminder made from it is deleted. */
export function reopenLoop(db: Database, id: string): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const l = t.select().from(openLoops).where(eq(openLoops.id, id)).get();
    if (!l) return;
    if (l.reminderId) {
      t.update(reminders)
        .set({ deletedAt: new Date() })
        .where(eq(reminders.id, l.reminderId))
        .run();
    }
    t.update(openLoops)
      .set({ status: 'open', reminderId: null, resolvedAt: null })
      .where(eq(openLoops.id, id))
      .run();
  });
}

export function openLoopCount(db: Database): number {
  return listOpenLoops(db).length;
}
