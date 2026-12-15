import Link from 'next/link';
import { formatEvery } from '@crm/core';
import { db } from '@/server/db';
import {
  getInsights,
  getRecap,
  loadInsightsData,
  type CircleStatus,
} from '@/server/model/insights';
import { BarChart, monthName, monthTicks, weekLabel, weekTicks } from '@/components/charts';
import { CircleDot, Empty, PersonLink, Section } from '@/components/ui';

export const metadata = { title: 'Insights' };

const STATUS: Record<CircleStatus, { label: string; icon: string; cls: string }> = {
  'on-track': {
    label: 'On track',
    icon: '✓',
    cls: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  slipping: {
    label: 'Slipping',
    icon: '!',
    cls: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
  overdue: {
    label: 'Overdue',
    icon: '!!',
    cls: 'bg-rose-50 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300',
  },
  'no-cadence': {
    label: 'No cadence',
    icon: '–',
    cls: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400',
  },
};

const KIND: Record<string, string> = {
  meet: 'In person',
  call: 'Calls',
  text: 'Texts',
  video: 'Video calls',
  email: 'Emails',
  social: 'Social',
  other: 'Other',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Stat({ value, label, hint }: { value: string; label: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
      <div className="text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      <div className="text-sm text-neutral-600 dark:text-neutral-400">{label}</div>
      {hint ? <div className="mt-1 text-xs text-neutral-500">{hint}</div> : null}
    </div>
  );
}

/** How your relationships are going: rhythm, circles, drift, connectors and the year. */
export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const now = new Date();
  const d = db();
  const data = loadInsightsData(d);
  const ins = getInsights(d, now, 26, data);
  const asked = Number(sp.year);
  const year =
    Number.isInteger(asked) && asked > 1900 && asked <= now.getFullYear()
      ? asked
      : now.getFullYear();
  const recap = getRecap(d, year, now, data);

  const trendBars = ins.trend.map((w, i) => {
    const current = i === ins.trend.length - 1;
    return {
      value: w.count,
      partial: current,
      label: `${weekLabel(w.start, w.count, 'touch', current)}, ${plural(w.people, 'person', 'people')}`,
    };
  });
  const trendUp = ins.recentAvgPerWeek - ins.avgPerWeek;

  if (ins.totals.touches === 0) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold tracking-tight">Insights</h1>
        <Section title="Nothing to chart yet">
          <Empty>
            Log a few touches (a call, a coffee, a text) and this page fills in: how often you reach
            out, which circles are slipping, who's drifting, and your year in people.{' '}
            <Link href="/" className="underline">
              Go to Today
            </Link>
          </Empty>
        </Section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Insights</h1>
        <p className="text-sm text-neutral-500">
          {plural(ins.totals.touches, 'touch', 'touches')} with{' '}
          {plural(ins.totals.people, 'person', 'people')} on record.
        </p>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          value={ins.recentAvgPerWeek.toFixed(1)}
          label="Touches a week, last 4 weeks"
          hint={
            Math.abs(trendUp) < 0.1
              ? 'Same as your 6-month average'
              : `${trendUp > 0 ? 'Up' : 'Down'} from ${ins.avgPerWeek.toFixed(1)} over 6 months`
          }
        />
        <Stat
          value={plural(ins.streak.current, 'week')}
          label="Streak"
          hint={
            ins.streak.atRisk
              ? 'Log a touch this week to keep it going'
              : `Longest: ${plural(ins.streak.longest, 'week')}`
          }
        />
        <Stat
          value={ins.checkIns.rate === null ? '–' : `${Math.round(ins.checkIns.rate * 100)}%`}
          label="Check-ins on time, 90 days"
          hint={
            ins.checkIns.total
              ? `${ins.checkIns.onTime} of ${ins.checkIns.total} within cadence`
              : 'Needs people with a cadence'
          }
        />
        <Stat
          value={String(ins.checkIns.streak)}
          label="On-time check-ins in a row"
          hint="Each within that person's cadence"
        />
      </div>

      <Section title="Touches per week">
        <BarChart
          title={`Touches per week for the last ${ins.trend.length} weeks`}
          bars={trendBars}
          ticks={weekTicks(
            ins.trend.map((w) => w.start),
            4,
          )}
        />
        <p className="mt-2 text-xs text-neutral-500">
          The last bar is this week so far. Hover a bar for the week's count.
        </p>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Circle health">
          {ins.circles.length === 0 ? (
            <Empty>No circles yet.</Empty>
          ) : (
            <ul className="space-y-3">
              {ins.circles.map((c) => {
                const s = STATUS[c.status];
                const tracked = c.ok + c.soon + c.due;
                return (
                  <li key={c.circle.id}>
                    <div className="flex items-center gap-2 text-sm">
                      <CircleDot color={c.circle.color} />
                      <Link
                        href={`/people?circle=${c.circle.id}`}
                        className="font-medium hover:underline"
                      >
                        {c.circle.name}
                      </Link>
                      <span className="text-neutral-500">
                        {plural(c.members, 'person', 'people')}
                        {c.circle.cadenceDays ? ` · ${formatEvery(c.circle.cadenceDays)}` : ''}
                      </span>
                      <span
                        className={`ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${s.cls}`}
                      >
                        <span aria-hidden>{s.icon}</span>
                        {s.label}
                      </span>
                    </div>
                    {tracked > 0 ? (
                      <>
                        <div
                          className="mt-1.5 flex h-2 gap-[2px] overflow-hidden rounded-full"
                          role="img"
                          aria-label={`${c.ok} in touch, ${c.soon} due soon, ${c.due} overdue`}
                        >
                          {c.ok ? (
                            <span className="bg-emerald-500" style={{ flexGrow: c.ok }} />
                          ) : null}
                          {c.soon ? (
                            <span className="bg-amber-400" style={{ flexGrow: c.soon }} />
                          ) : null}
                          {c.due ? (
                            <span className="bg-rose-500" style={{ flexGrow: c.due }} />
                          ) : null}
                        </div>
                        <div className="mt-1 text-xs text-neutral-500">
                          {c.ok} in touch · {c.soon} due soon · {c.due} overdue
                          {c.mostOverdue.length ? (
                            <>
                              {' '}
                              ·{' '}
                              {c.mostOverdue.map((p, i) => (
                                <span key={p.id}>
                                  {i ? ', ' : ''}
                                  <Link href={`/people/${p.id}`} className="hover:underline">
                                    {p.name}
                                  </Link>
                                </span>
                              ))}
                            </>
                          ) : null}
                        </div>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section title="Drifting away">
          {ins.drifting.length === 0 ? (
            <Empty>Nobody is past twice their usual gap. Nice.</Empty>
          ) : (
            <ul className="space-y-2 text-sm">
              {ins.drifting.map((p) => (
                <li key={p.id} className="flex items-baseline gap-2">
                  {p.circle ? <CircleDot color={p.circle.color} /> : <span className="w-2.5" />}
                  <PersonLink id={p.id} name={p.name} />
                  <span className="ml-auto text-right text-xs text-neutral-500">
                    {p.daysSince} days since · usually {formatEvery(p.usualGap)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-neutral-500">
            People you saw on a rhythm (3+ touches) who've now gone twice as long as usual.
          </p>
        </Section>

        <Section title="Most connected">
          {ins.connectors.length === 0 ? (
            <Empty>
              Add relationships, introductions, or log a touch with several people at once to see
              who ties your people together.
            </Empty>
          ) : (
            <ul className="space-y-2 text-sm">
              {ins.connectors.map((c) => (
                <li key={c.id} className="flex items-baseline gap-2">
                  <PersonLink id={c.id} name={c.name} />
                  <span
                    className="ml-auto text-xs text-neutral-500"
                    title={`${c.via.relationships} via relationships, ${c.via.together} seen together, ${c.via.introductions} via introductions`}
                  >
                    linked to {plural(c.connections, 'person', 'people')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Introducers">
          {ins.introducers.length === 0 ? (
            <Empty>
              Set "Introduced by" on someone's page to see who brings people into your life.
            </Empty>
          ) : (
            <ul className="space-y-2 text-sm">
              {ins.introducers.map((c) => (
                <li key={c.id} className="flex items-baseline gap-2">
                  <PersonLink id={c.id} name={c.name} />
                  <span className="ml-auto text-xs text-neutral-500">
                    introduced {c.introduced} · {c.stillInTouch} in touch lately
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <Recap recap={recap} />
    </div>
  );
}

function Recap({ recap: r }: { recap: ReturnType<typeof getRecap> }) {
  return (
    <section
      id="recap"
      className="scroll-mt-20 rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">
          Your {r.year} in people{r.partial ? ' so far' : ''}
        </h2>
        {r.years.length > 1 ? (
          <nav className="flex gap-1 text-sm" aria-label="Recap year">
            {r.years.map((y) => (
              <Link
                key={y}
                href={`/insights?year=${y}#recap`}
                aria-current={y === r.year ? 'page' : undefined}
                className={`rounded-md px-2 py-1 ${
                  y === r.year
                    ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                    : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800'
                }`}
              >
                {y}
              </Link>
            ))}
          </nav>
        ) : null}
      </div>

      {r.touches === 0 && r.newPeople === 0 ? (
        <Empty>Nothing logged in {r.year}.</Empty>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat value={String(r.touches)} label={r.touches === 1 ? 'touch' : 'touches'} />
            <Stat
              value={String(r.peopleReached)}
              label={r.peopleReached === 1 ? 'person reached' : 'people reached'}
            />
            <Stat
              value={String(r.newPeople)}
              label="new in your CRM"
              hint={r.metThisYear.length ? `${r.metThisYear.length} met this year` : undefined}
            />
            <Stat
              value={plural(r.longestStreak, 'week')}
              label="longest streak"
              hint={r.notes ? `${plural(r.notes, 'note')} written` : undefined}
            />
          </div>

          {r.touches > 0 ? (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                By month
                {r.busiestMonth !== null ? (
                  <span className="font-normal normal-case tracking-normal">
                    {' '}
                    · busiest was {monthName(r.busiestMonth)}
                  </span>
                ) : null}
              </h3>
              <BarChart
                title={`Touches per month in ${r.year}`}
                className="h-20"
                ticks={monthTicks()}
                bars={r.months.map((n, i) => ({
                  value: n,
                  label: `${monthName(i)}: ${plural(n, 'touch', 'touches')}`,
                }))}
              />
            </div>
          ) : null}

          <div className="grid gap-5 sm:grid-cols-3">
            {r.top.length ? (
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                  Most time with
                </h3>
                <ol className="space-y-1 text-sm">
                  {r.top.map((p) => (
                    <li key={p.id} className="flex gap-2">
                      <PersonLink id={p.id} name={p.name} />
                      <span className="ml-auto tabular-nums text-neutral-500">{p.count}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            {r.byKind.length ? (
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                  How you kept in touch
                </h3>
                <ul className="space-y-1 text-sm">
                  {r.byKind.map((k) => (
                    <li key={k.kind} className="flex gap-2">
                      <span>{KIND[k.kind] ?? k.kind}</span>
                      <span className="ml-auto tabular-nums text-neutral-500">{k.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {r.reconnected.length || r.metThisYear.length ? (
              <div>
                {r.reconnected.length ? (
                  <>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      Back in touch
                    </h3>
                    <ul className="mb-4 space-y-1 text-sm">
                      {r.reconnected.map((p) => (
                        <li key={p.id} className="flex gap-2">
                          <PersonLink id={p.id} name={p.name} />
                          <span className="ml-auto text-xs text-neutral-500">
                            after {Math.round(p.gapDays / 30)} months
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {r.metThisYear.length ? (
                  <>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      Met in {r.year}
                    </h3>
                    <p className="text-sm">
                      {r.metThisYear.slice(0, 12).map((p, i) => (
                        <span key={p.id}>
                          {i ? ', ' : ''}
                          <PersonLink id={p.id} name={p.name} />
                        </span>
                      ))}
                      {r.metThisYear.length > 12 ? ` and ${r.metThisYear.length - 12} more` : ''}
                    </p>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}
