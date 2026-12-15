/** People who are probably the same person, minus pairs you said aren't. Reads only. */
import { contactMethods, isNull, people, type Database } from '@crm/db';
import { duplicatePairKey, findDuplicates, fullName, type DuplicatePair } from '@crm/core';
import { dismissedDuplicatePairs } from './mutations';

export interface DuplicateSide {
  id: string;
  name: string;
  details: string[];
  createdAt: Date;
}

export interface DuplicateCandidate extends DuplicatePair {
  people: [DuplicateSide, DuplicateSide];
}

export function duplicateCandidates(db: Database): DuplicateCandidate[] {
  const everyone = db
    .select({
      id: people.id,
      firstName: people.firstName,
      lastName: people.lastName,
      nickname: people.nickname,
      createdAt: people.createdAt,
    })
    .from(people)
    .where(isNull(people.deletedAt))
    .all();
  const methods = db
    .select({
      personId: contactMethods.personId,
      kind: contactMethods.kind,
      value: contactMethods.value,
    })
    .from(contactMethods)
    .all();
  const byPerson = new Map<string, { kind: string; value: string }[]>();
  for (const m of methods) byPerson.set(m.personId, [...(byPerson.get(m.personId) ?? []), m]);
  const dismissed = dismissedDuplicatePairs(db);
  const info = new Map(everyone.map((p) => [p.id, p]));
  return findDuplicates(everyone.map((p) => ({ ...p, contacts: byPerson.get(p.id) ?? [] })))
    .filter((pair) => !dismissed.has(duplicatePairKey(pair.a, pair.b)))
    .map((pair) => {
      const side = (id: string): DuplicateSide => {
        const p = info.get(id)!;
        return {
          id,
          name: fullName(p),
          createdAt: p.createdAt,
          details: (byPerson.get(id) ?? [])
            .filter((m) => m.kind === 'email' || m.kind === 'phone' || m.kind === 'social')
            .map((m) => m.value)
            .slice(0, 3),
        };
      };
      // The older record is the one to keep by default.
      const [x, y] = [side(pair.a), side(pair.b)].sort(
        (u, v) => u.createdAt.getTime() - v.createdAt.getTime(),
      ) as [DuplicateSide, DuplicateSide];
      return { ...pair, a: x.id, b: y.id, people: [x, y] };
    });
}

/** How many pairs are waiting for a look, for the sidebar. */
export function duplicateCount(db: Database): number {
  return duplicateCandidates(db).length;
}
