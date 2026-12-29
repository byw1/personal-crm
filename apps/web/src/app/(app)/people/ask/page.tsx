import Link from 'next/link';
import { todayIn } from '@crm/core/shared';
import { allCircles, allTags, listPeople } from '@/server/people';
import { db } from '@/server/db';
import { requireUser } from '@/server/session';
import { AiError } from '@/server/ai/client';
import { askToFilter, isEmptyFilter, type AskFilter } from '@/server/ai/features';
import { runAsk } from '@/server/ai/ask';
import { aiFeatures, completerFor } from '@/server/ai/runtime';
import { personListRow } from '@/lib/person-row';
import { PeopleList } from '@/components/people-list';
import { Empty, buttonClass, inputClass } from '@/components/ui';

export const metadata = { title: 'Ask' };
export const dynamic = 'force-dynamic';

type Search = Promise<Record<string, string | string[] | undefined>>;

const EXAMPLES = [
  'Founders in Austin I haven’t talked to in 3 months',
  'Close friends I haven’t seen this month',
  'Designers at startups',
  'People who like climbing',
];

function chips(f: AskFilter): string[] {
  const out: string[] = [];
  const join = (xs: string[]) => xs.join(' or ');
  if (f.roles.length) out.push(join(f.roles));
  if (f.places.length) out.push(`in ${join(f.places)}`);
  if (f.companies.length) out.push(`at ${join(f.companies)}`);
  if (f.tags.length) out.push(`#${join(f.tags)}`);
  if (f.circles.length) out.push(`${join(f.circles)} circle`);
  if (f.keywords.length) out.push(`mentions ${join(f.keywords)}`);
  if (f.starred) out.push('starred');
  if (f.neverInTouch) out.push('never in touch');
  if (f.notInTouchForDays) out.push(`not in touch for ${f.notInTouchForDays}+ days`);
  if (f.inTouchWithinDays) out.push(`in touch in the last ${f.inTouchWithinDays} days`);
  return out;
}

export default async function AskPage({ searchParams }: { searchParams: Search }) {
  await requireUser();
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? '';
  const on = aiFeatures().search;

  let filter: AskFilter | null = null;
  let error: string | null = null;
  let ids: string[] = [];
  if (q && on) {
    try {
      filter = await askToFilter(db(), completerFor('search'), q, todayIn());
      ids = isEmptyFilter(filter) ? [] : runAsk(db(), filter);
    } catch (err) {
      if (!(err instanceof AiError)) console.error('[crm] Ask failed:', err);
      error = err instanceof AiError ? err.message : 'Something went wrong asking Claude.';
    }
  }
  const byId = new Map(listPeople({}).map((p) => [p.id, p]));
  const people = ids.flatMap((id) => byId.get(id) ?? []);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-xl font-semibold">Ask about your people</h1>
      {!on ? (
        <Empty>
          Ask answers questions in plain words, with Claude. Turn it on in{' '}
          <Link href="/settings/ai" className="underline">
            Settings → AI
          </Link>
          , or use the{' '}
          <Link href="/people" className="underline">
            People filters
          </Link>
          .
        </Empty>
      ) : (
        <form action="/people/ask" role="search" className="flex gap-2">
          <input
            name="q"
            type="search"
            defaultValue={q}
            autoFocus={!q}
            placeholder={EXAMPLES[0]}
            aria-label="Ask about your people"
            enterKeyHint="search"
            className={inputClass}
          />
          <button className={buttonClass}>Ask</button>
        </form>
      )}

      {on && !q ? (
        <ul className="space-y-1 text-sm">
          {EXAMPLES.map((e) => (
            <li key={e}>
              <Link
                href={`/people/ask?q=${encodeURIComponent(e)}`}
                className="text-neutral-600 hover:underline dark:text-neutral-400"
              >
                “{e}”
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? <p className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}

      {filter ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{filter.explanation}</span>
            {chips(filter).map((c) => (
              <span
                key={c}
                className="rounded-full bg-neutral-200 px-2.5 py-0.5 text-xs dark:bg-neutral-800"
              >
                {c}
              </span>
            ))}
          </div>
          {isEmptyFilter(filter) ? (
            <Empty>
              Couldn’t find anything to search on in that. Try naming a place, a job, a tag or a
              time.
            </Empty>
          ) : people.length === 0 ? (
            <Empty>Nobody matches.</Empty>
          ) : (
            <PeopleList
              people={people.map(personListRow)}
              circles={allCircles().map((c) => ({ id: c.id, name: c.name }))}
              tags={allTags().map((t) => ({ id: t.id, name: t.name }))}
              archived={false}
            />
          )}
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {people.length} {people.length === 1 ? 'person' : 'people'} · Claude turned your
            question into these filters; the matching is done here on your Mac.
          </p>
        </div>
      ) : null}
    </div>
  );
}
