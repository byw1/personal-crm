import Link from 'next/link';
import { directAskText, introAskText, tieLabel } from '@crm/core/shared';
import { db } from '@/server/db';
import { findIntros, loadNetwork, phonesFor, topCompanies } from '@/server/model/network';
import { DraftDisclosure } from '@/components/network/draft-box';
import {
  Empty,
  EmptyState,
  PageHeader,
  PersonLink,
  Section,
  Tip,
  buttonClass,
  chipClass,
  inputClass,
} from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Warm intros' };

function TieBadge({ tie }: { tie: number }) {
  const label = tieLabel(tie);
  const cls =
    label === 'Close'
      ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
      : label === 'Good'
        ? 'bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300'
        : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400';
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{label} tie</span>;
}

/** "Who can get me to someone at Stripe?" */
export default async function IntrosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const sp = await searchParams;
  const q = (sp.q ?? '').trim().slice(0, 80);
  const d = db();
  const base = loadNetwork(d);
  const res = q ? findIntros(base, q) : null;
  const suggestions = topCompanies(base, 8);
  const phones = res
    ? phonesFor(d, [...res.paths.map((p) => p.bridge.id), ...res.direct.map((t) => t.id)])
    : new Map<string, string>();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Warm intros"
        subtitle="Who can get you to someone at a company, with a tag, or in a role? Ranked by how well you know the person who'd make the intro."
      />

      <form role="search" action="/network/intros" className="flex flex-wrap gap-2">
        <label htmlFor="intro-q" className="sr-only">
          Company, tag or job title
        </label>
        <input
          id="intro-q"
          name="q"
          defaultValue={q}
          placeholder="Stripe, investor, designer…"
          className={`${inputClass} max-w-md flex-1`}
          autoComplete="off"
          data-page-search
        />
        <button className={buttonClass}>Find a way in</button>
      </form>

      {suggestions.length ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-neutral-500">Try:</span>
          {suggestions.map((c) => (
            <Link
              key={c.name}
              href={`/network/intros?q=${encodeURIComponent(c.name)}`}
              className={chipClass(q.toLowerCase() === c.name.toLowerCase())}
            >
              {c.name}
            </Link>
          ))}
        </div>
      ) : null}

      {!res ? (
        <EmptyState title="Find a warm way in">
          Type a company, a tag or a job title. You&apos;ll see who you already know there, and
          which friends could introduce you to the rest, with a drafted ask for each.
        </EmptyState>
      ) : res.total === 0 ? (
        <EmptyState title={`Nobody matches “${res.query}” yet`}>
          The finder looks at people&apos;s companies (now and before), tags and job titles. Add
          where people work on their page, or try another spelling.
        </EmptyState>
      ) : (
        <>
          <p className="text-sm text-neutral-600 dark:text-neutral-400" role="status">
            {res.total} {res.total === 1 ? 'person' : 'people'} match
            {res.matched.length ? ` (${res.matched.join(', ')})` : ''}.
          </p>

          <Section title={`You already know (${res.direct.length})`}>
            {res.direct.length === 0 ? (
              <Empty>Nobody in this group you know well yet.</Empty>
            ) : (
              <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {res.direct.map((t) => (
                  <li key={t.id} className="py-3 first:pt-0 last:pb-0" data-nav-item>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <PersonLink id={t.id} name={t.name} />
                      <TieBadge tie={t.tie} />
                      <span className="text-xs text-neutral-500">{t.why}</span>
                    </div>
                    <DraftDisclosure
                      summary="Draft a note"
                      label={`Note to ${t.name}`}
                      phone={phones.get(t.id)}
                      text={directAskText({ first: t.firstName, about: res.about })}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title={`Warm intros (${res.paths.length})`}>
            {res.paths.length === 0 ? (
              <Tip tip="Nobody links you to them yet. Links come from relationships, people you've seen together, who introduced whom, and shared employers." />
            ) : (
              <ol className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {res.paths.map((p) => (
                  <li key={p.bridge.id} className="py-3 first:pt-0 last:pb-0" data-nav-item>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      <span className="text-neutral-500">Ask</span>
                      <PersonLink id={p.bridge.id} name={p.bridge.name} />
                      <TieBadge tie={p.bridge.tie} />
                      <span aria-hidden className="text-neutral-400">
                        →
                      </span>
                      <span className="text-neutral-500">to introduce</span>
                      <PersonLink id={p.target.id} name={p.target.name} />
                    </div>
                    <div className="mt-1 text-xs text-neutral-500">
                      {p.target.firstName}: {p.target.why}. {p.bridge.firstName} and{' '}
                      {p.target.firstName}: {p.link.label}.
                      {p.alsoKnows.length
                        ? ` Also knows ${p.alsoKnows
                            .slice(0, 3)
                            .map((a) => a.name)
                            .join(
                              ', ',
                            )}${p.alsoKnows.length > 3 ? ` and ${p.alsoKnows.length - 3} more` : ''}.`
                        : ''}
                    </div>
                    <DraftDisclosure
                      summary="Draft the ask"
                      label={`Ask ${p.bridge.name} for an intro`}
                      phone={phones.get(p.bridge.id)}
                      text={introAskText({
                        bridgeFirst: p.bridge.firstName,
                        targetName: p.target.name,
                        targetFirst: p.target.firstName,
                        about: p.target.why.includes(res.about) ? res.about : null,
                        link: p.link.phrase,
                      })}
                    />
                  </li>
                ))}
              </ol>
            )}
          </Section>

          {res.cold.length ? (
            <Section title={`No warm path yet (${res.cold.length})`}>
              <ul className="space-y-1.5 text-sm">
                {res.cold.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-2">
                    <PersonLink id={t.id} name={t.name} />
                    <span className="text-xs text-neutral-500">{t.why}</span>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </>
      )}
    </div>
  );
}
