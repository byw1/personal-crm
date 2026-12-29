import Link from 'next/link';
import { timeAgo } from '@crm/core/shared';
import { db } from '@/server/db';
import { requireUser } from '@/server/session';
import { claudeReach } from '@/server/claude-reach';
import { promptText } from '@/lib/claude-prompts';
import { AskClaude, ConnectClaudeHint } from '@/components/ask-claude';
import { looseSearch } from '@/server/model/meaning';
import { Empty, buttonClass, inputClass } from '@/components/ui';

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
 * It widens the question into related words; Claude, once connected, can
 * read the notes themselves.
 */
export default async function MeaningPage({ searchParams }: { searchParams: Search }) {
  await requireUser();
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 300) ?? '';
  const claude = claudeReach();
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
          <ConnectClaudeHint reach={claude}>
            Connect Claude to have it read your notes and answer
          </ConnectClaudeHint>
        </div>
      ) : (
        <div className="space-y-3">
          <AskClaude reach={claude} prompt={promptText('ask', { question: q })}>
            Ask Claude instead
          </AskClaude>
          <Results q={q} />
        </div>
      )}
    </div>
  );
}

function Results({ q }: { q: string }) {
  const hits = looseSearch(db(), q);
  return (
    <div className="space-y-3">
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
