import Link from 'next/link';
import { db } from '@/server/db';
import { groupMoves, suggestCircles } from '@/server/model/circle-suggest';
import { CircleMoves } from '@/components/messages';
import { Section, Tip } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Sort circles for me' };
export const dynamic = 'force-dynamic';

/** People named in each circle's list; the rest move together as "and N more". */
const SHOW = 40;

/**
 * Circles from real behaviour: everyone you were in touch with this year,
 * ranked by how often, with moves suggested. Nothing changes until you press
 * Move, and Undo puts everyone back.
 */
export default async function SuggestCirclesPage() {
  await requireUser();
  const s = suggestCircles(db());
  const groups = groupMoves(s.moves, SHOW).map((g) => ({
    ...g,
    shown: g.shown.map(({ personId, name, fromName, why, up }) => ({
      personId,
      name,
      fromName,
      why,
      up,
    })),
  }));
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header>
        <p className="text-sm">
          <Link href="/circles" className="text-neutral-500 hover:underline">
            ← Circles
          </Link>
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">Sort circles for me</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Ranked by how often you’re actually in touch: touches you’ve logged, meetings
          {s.usedMessages ? ', and texts and calls from your Mac' : ''}. The people you talk to most
          go in {s.tiers[0]?.name ?? 'your closest circle'}, the next in{' '}
          {s.tiers[1]?.name ?? 'the next'}, everyone else you saw this year in{' '}
          {s.tiers[2]?.name ?? 'the last'}. Moves closer are ticked; moves further out are up to
          you.
        </p>
      </header>
      {!s.usedMessages ? (
        <Tip
          tip={
            <>
              This gets much better with your texts and calls. Turn on{' '}
              <strong>Messages &amp; Calls</strong> in the Mac app.
            </>
          }
        />
      ) : null}
      {groups.length === 0 ? (
        <Section title="Nothing to move">
          <p className="text-sm text-neutral-500">
            {s.ranked
              ? `Your circles already match how you keep in touch with the ${s.ranked} people you were in touch with this year.`
              : 'No touches in the last year yet. Log a few, or turn on Messages & Calls in the Mac app.'}
          </p>
        </Section>
      ) : (
        <CircleMoves groups={groups} />
      )}
    </div>
  );
}
