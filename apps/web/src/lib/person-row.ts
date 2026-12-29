import { initials } from '@crm/core/shared';
import type { PersonCard } from '@/server/people';
import type { PersonListRow } from '@/components/people-list';

/** A person as one line of the people list, without the fields it doesn't show. */
export function personListRow(p: PersonCard): PersonListRow {
  const job =
    p.title && p.company ? `${p.title} at ${p.company.name}` : (p.company?.name ?? p.title);
  return {
    id: p.id,
    name: p.name,
    initials: initials(p),
    line: [job, p.city].filter(Boolean).join(' · ') || p.summary || '',
    circle: p.circle,
    lastTouchAt: p.lastTouchAt,
    health: p.health,
    starred: p.starred,
  };
}
