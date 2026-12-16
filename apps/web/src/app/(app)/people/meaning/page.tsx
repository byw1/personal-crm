import Link from 'next/link';
import { Suspense } from 'react';
import { meaningTerms, timeAgo } from '@crm/core/shared';
import { db } from '@/server/db';
import { requireUser } from '@/server/session';
import { AiError } from '@/server/ai/client';
import { rerankMeaning, widenQuestion } from '@/server/ai/smart';
import { aiFeatures, completerFor } from '@/server/ai/runtime';
import { looseSearch, searchByTerms, type MeaningHit } from '@/server/model/meaning';
import { Empty, Spinner, Tip, buttonClass, inputClass } from '@/components/ui';

export const metadata = { title: 'Search by meaning' };
export const dynamic = 'force-dynamic';

type Search = Promise<Record<string, string | string[] | undefined>>;

const EXAMPLES = [
  'Who was thinking about leaving their job?',
  'Who just had a baby?',
  'Who is moving soon?',
  'Who’s going through a hard time?',
];

/**
 * Search every note and touch log by what it means, not just its words.
 * Without AI it widens the question into related words; with AI on, Claude
 * widens it further and rereads the matches, keeping the ones that answer.
 */
export default async function MeaningPage({ searchParams }: { searchParams: Search }) {
  await requireUser();
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 300) ?? '';
  const ai = aiFeatures().meaning;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Search by meaning</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Ask about what’s going on in people’s lives. Every note and touch log is searched,
          including ones that say it in other words.
        </p>
      </div>
      <form action="/people/meaning" role="search" className="flex gap-2">
        <input
          name="q"
          defaultValue={q}
          autoFocus={!q}
          aria-label="Your question"
          placeholder="Who was thinking about leaving their job?"
          className={inputClass}
          data-page-search
        />
        <button className={buttonClass}>Search</button>
      </form>
      {!q ? (
        <div className="space-y-3">
          <ul className="flex flex-wrap gap-2 text-sm">
            {EXAMPLES.map((e) => (
              <li key={e}>
                <Link
                  href={`/people/meaning?q=${encodeURIComponent(e)}`}
                  className="inline-block rounded-full border border-neutral-200 px-3 py-1 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900"
                >
                  {e}
                </Link>
              </li>
            ))}
          </ul>
          {!ai ? (
            <Tip
              tip={
                <>
                  Works now with related words. Turn on{' '}
                  <Link href="/settings/ai" className="underline">
                    Settings → AI → Search by meaning
                  </Link>{' '}
                  and Claude reads the matches too, so only the ones that answer show.
                </>
              }
            />
          ) : null}
        </div>
      ) : (
        <Suspense
          key={q}
          fallback={
            <p className="flex items-center gap-2 text-sm text-neutral-500">
              <Spinner /> {ai ? 'Claude is reading your notes…' : 'Searching…'}
            </p>
          }
        >
          <Results q={q} ai={ai} />
        </Suspense>
      )}
    </div>
  );
}

async function Results({ q, ai }: { q: string; ai: boolean }) {
  let hits: MeaningHit[] = [];
  let note: string | null = null;
  if (ai) {
    try {
      const complete = completerFor('meaning');
      const words = await widenQuestion(complete, q);
      const candidates = searchByTerms(db(), [...new Set([...meaningTerms(q), ...words])], 40);
      hits = await rerankMeaning(complete, q, candidates);
    } catch (err) {
      if (!(err instanceof AiError)) console.error('[crm] meaning search failed:', err);
      note = `${err instanceof AiError ? err.message : 'Claude couldn’t help this time.'} Showing word matches instead.`;
      hits = looseSearch(db(), q);
    }
  } else {
    hits = looseSearch(db(), q);
  }
  return (
    <div className="space-y-3">
      {note ? <p className="text-sm text-amber-700 dark:text-amber-400">{note}</p> : null}
      {hits.length === 0 ? (
        <Empty>Nothing in your notes seems to answer that. Try other words.</Empty>
      ) : (
        <ul
          data-testid="meaning-results"
          className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-950"
        >
          {hits.map((h) => (
            <li key={`${h.kind}:${h.id}`} className="px-4 py-3">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                {h.people.map((p, i) => (
                  <span key={p.id}>
                    {i > 0 ? ', ' : ''}
                    <Link
                      href={`/people/${p.id}`}
                      data-nav-item
                      className="font-medium hover:underline"
                    >
                      {p.name}
                    </Link>
                  </span>
                ))}
                <span className="text-xs text-neutral-500">
                  {h.kind === 'note' ? 'note' : 'touch'} · {timeAgo(h.at)}
                </span>
              </div>
              {h.why ? (
                <p className="mt-0.5 text-sm text-accent-800 dark:text-accent-300">{h.why}</p>
              ) : null}
              <p className="mt-1 line-clamp-3 text-sm text-neutral-600 dark:text-neutral-400">
                {h.text}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
