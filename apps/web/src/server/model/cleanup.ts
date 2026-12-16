/**
 * Nightly self-cleaning. Safe fixes happen by themselves and can all be
 * undone from Settings → Daily loop: phone formats, lowercase emails,
 * stray spaces in names, and the same email or phone twice on one person.
 * Things that need a judgement call (two records that are certainly the
 * same person, people you've never been in touch with in years, reminders
 * long overdue) are listed for one-tap action instead.
 */
import {
  and,
  contactMethods,
  eq,
  getSetting,
  isNull,
  lt,
  people,
  reminders,
  setSetting,
  type Database,
} from '@crm/db';
import {
  addDays,
  duplicatePairKey,
  fullName,
  nameKey,
  normalizeContact,
  tidyEmail,
  tidyPhone,
  tidyText,
} from '@crm/core/shared';
import { dismissedDuplicatePairs } from './mutations';

const LAST_KEY = 'cleanup.last';
/** Keep at most this many changes for Undo; past that the rest still run but can't be undone. */
const MAX_LOGGED = 5000;

type PersonField = 'firstName' | 'lastName' | 'nickname' | 'city';

export type CleanupChange =
  | { kind: 'person'; id: string; field: PersonField; before: string | null; after: string }
  | {
      kind: 'contact';
      id: string;
      before: { value: string; normalized: string | null };
      after: { value: string; normalized: string | null };
    }
  | { kind: 'contact-removed'; row: typeof contactMethods.$inferSelect };

export interface CleanupReport {
  ranAt: number;
  counts: { phones: number; emails: number; names: number; repeats: number };
  /** Changes made, for Undo. */
  changes: CleanupChange[];
  /** True once the changes have been undone. */
  undone?: boolean;
  /** Whether every change was logged (false past MAX_LOGGED). */
  complete: boolean;
}

export interface CertainDuplicate {
  keepId: string;
  dropId: string;
  name: string;
  shared: string;
}

export interface CleanupFindings {
  duplicates: CertainDuplicate[];
  /** Never in touch, no cadence, not starred, added 2+ years ago. */
  stalePeople: { id: string; name: string }[];
  /** Open one-off reminders more than 90 days late. */
  staleReminders: { id: string; title: string; dueOn: string }[];
}

/** Make the safe fixes now. Saves the report (with what it changed) as the latest. */
export function runCleanup(db: Database, now = new Date()): CleanupReport {
  const changes: CleanupChange[] = [];
  const counts = { phones: 0, emails: 0, names: 0, repeats: 0 };
  db.transaction((tx) => {
    const t = tx as unknown as Database;

    // Names and city: stray and doubled spaces.
    const fields: PersonField[] = ['firstName', 'lastName', 'nickname', 'city'];
    for (const p of t.select().from(people).where(isNull(people.deletedAt)).all()) {
      for (const f of fields) {
        const after = tidyText(p[f]);
        if (!after) continue;
        t.update(people)
          .set({ [f]: after })
          .where(eq(people.id, p.id))
          .run();
        changes.push({ kind: 'person', id: p.id, field: f, before: p[f], after });
        counts.names++;
      }
    }

    // Phones and emails: one format, then drop exact repeats on the same person.
    const rows = t.select().from(contactMethods).all();
    const seen = new Map<string, string>();
    for (const r of rows.sort(
      (a, b) =>
        Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt.getTime() - b.createdAt.getTime(),
    )) {
      let value = r.value;
      if (r.kind === 'phone') value = tidyPhone(r.value) ?? r.value;
      else if (r.kind === 'email') value = tidyEmail(r.value) ?? r.value;
      const normalized = normalizeContact(r.kind, value);
      const dupKey = `${r.personId}|${r.kind}|${normalized ?? value.toLowerCase()}`;
      if (seen.has(dupKey) && (r.kind === 'phone' || r.kind === 'email' || r.kind === 'url')) {
        t.delete(contactMethods).where(eq(contactMethods.id, r.id)).run();
        changes.push({ kind: 'contact-removed', row: r });
        counts.repeats++;
        continue;
      }
      seen.set(dupKey, r.id);
      if (value !== r.value || normalized !== r.normalized) {
        t.update(contactMethods)
          .set({ value, normalized })
          .where(eq(contactMethods.id, r.id))
          .run();
        changes.push({
          kind: 'contact',
          id: r.id,
          before: { value: r.value, normalized: r.normalized },
          after: { value, normalized },
        });
        if (value !== r.value) {
          if (r.kind === 'phone') counts.phones++;
          else if (r.kind === 'email') counts.emails++;
        }
      }
    }
  });
  const report: CleanupReport = {
    ranAt: now.getTime(),
    counts,
    changes: changes.slice(0, MAX_LOGGED),
    complete: changes.length <= MAX_LOGGED,
  };
  // An empty run doesn't replace a recent one you might still want to undo.
  const prev = lastCleanup(db);
  if (changes.length || !prev || prev.undone || now.getTime() - prev.ranAt > 7 * 864e5) {
    setSetting(db, LAST_KEY, report);
  }
  return report;
}

export function lastCleanup(db: Database): CleanupReport | null {
  return getSetting<CleanupReport>(db, LAST_KEY) ?? null;
}

/**
 * Put back what the latest clean-up changed. A value you've edited since is
 * left as you made it. Returns how many changes were reversed.
 */
export function undoCleanup(db: Database): number {
  const report = lastCleanup(db);
  if (!report || report.undone) return 0;
  let n = 0;
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    for (const c of [...report.changes].reverse()) {
      if (c.kind === 'person') {
        const p = t.select().from(people).where(eq(people.id, c.id)).get();
        if (p && p[c.field] === c.after) {
          t.update(people)
            .set({ [c.field]: c.before })
            .where(eq(people.id, c.id))
            .run();
          n++;
        }
      } else if (c.kind === 'contact') {
        const r = t.select().from(contactMethods).where(eq(contactMethods.id, c.id)).get();
        if (r && r.value === c.after.value) {
          t.update(contactMethods).set(c.before).where(eq(contactMethods.id, c.id)).run();
          n++;
        }
      } else {
        const row = c.row as typeof contactMethods.$inferSelect & {
          createdAt: Date | number;
          updatedAt: Date | number;
        };
        const live = t
          .select({ id: people.id })
          .from(people)
          .where(eq(people.id, row.personId))
          .get();
        if (!live) continue;
        t.insert(contactMethods)
          .values({
            ...row,
            createdAt: new Date(row.createdAt),
            updatedAt: new Date(row.updatedAt),
          })
          .onConflictDoNothing()
          .run();
        n++;
      }
    }
  });
  setSetting(db, LAST_KEY, { ...report, undone: true });
  return n;
}

/** What needs a decision: certain duplicates and stale records. Reads only. */
export function cleanupFindings(db: Database, now: Date, today: string): CleanupFindings {
  const live = db
    .select()
    .from(people)
    .where(and(isNull(people.deletedAt), isNull(people.archivedAt)))
    .all();
  const byId = new Map(live.map((p) => [p.id, p]));

  // Certain duplicates: the same name and a shared email or phone.
  const dismissed = dismissedDuplicatePairs(db);
  const byDetail = new Map<string, Set<string>>();
  for (const c of db.select().from(contactMethods).all()) {
    if ((c.kind !== 'email' && c.kind !== 'phone') || !c.normalized || !byId.has(c.personId)) {
      continue;
    }
    const k = `${c.kind}:${c.kind === 'phone' ? c.normalized.replace(/\D/g, '').slice(-10) : c.normalized}`;
    const set = byDetail.get(k) ?? new Set();
    set.add(c.personId);
    byDetail.set(k, set);
  }
  const duplicates: CertainDuplicate[] = [];
  const paired = new Set<string>();
  for (const [detail, ids] of byDetail) {
    const list = [...ids];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = byId.get(list[i]!)!;
        const b = byId.get(list[j]!)!;
        const pk = duplicatePairKey(a.id, b.id);
        if (paired.has(a.id) || paired.has(b.id) || dismissed.has(pk)) continue;
        if (nameKey(a.firstName, a.lastName) !== nameKey(b.firstName, b.lastName)) continue;
        // Keep the older record; it's the one other things link to.
        const [keep, drop] = a.createdAt <= b.createdAt ? [a, b] : [b, a];
        paired.add(a.id);
        paired.add(b.id);
        duplicates.push({
          keepId: keep.id,
          dropId: drop.id,
          name: fullName(keep),
          shared: detail.startsWith('email:') ? 'same email' : 'same phone',
        });
      }
    }
  }

  const twoYearsAgo = now.getTime() - 730 * 864e5;
  const noteCounts = new Map(
    (
      db.$client
        .prepare(
          `select person_id as id, count(*) as n from notes where deleted_at is null and person_id is not null group by person_id`,
        )
        .all() as { id: string; n: number }[]
    ).map((r) => [r.id, r.n]),
  );
  const stalePeople = live
    .filter(
      (p) =>
        !p.lastTouchAt &&
        !p.circleId &&
        !p.cadenceDays &&
        !p.starred &&
        p.source !== 'sample' &&
        p.createdAt.getTime() < twoYearsAgo &&
        !noteCounts.get(p.id),
    )
    .map((p) => ({ id: p.id, name: fullName(p) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const staleReminders = db
    .select({
      id: reminders.id,
      title: reminders.title,
      dueOn: reminders.dueOn,
      snoozedUntil: reminders.snoozedUntil,
    })
    .from(reminders)
    .where(
      and(
        isNull(reminders.doneAt),
        isNull(reminders.deletedAt),
        eq(reminders.repeat, 'none'),
        lt(reminders.dueOn, addDays(today, -90)),
      ),
    )
    .all()
    .filter((r) => !r.snoozedUntil || r.snoozedUntil < addDays(today, -90))
    .map(({ id, title, dueOn }) => ({ id, title, dueOn }));

  return { duplicates, stalePeople, staleReminders };
}
