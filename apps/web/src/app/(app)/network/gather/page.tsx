import Link from 'next/link';
import { asc, circles } from '@crm/db';
import { db } from '@/server/db';
import { loadNetwork, placesData, planGathering, type GatherScope } from '@/server/model/network';
import { GatherPlanner } from '@/components/network/gather-planner';
import {
  EmptyState,
  Label,
  PageHeader,
  PersonLink,
  Section,
  buttonClass,
  inputClass,
  linkButtonClass,
} from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Plan a gathering' };

const ids = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .filter((x) => /^per_[a-z0-9]+$/i.test(x))
    .slice(0, 50);

/** Pick a few overdue people who'd enjoy each other, and draft the invite. */
export default async function GatherPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const sp = await searchParams;
  const d = db();
  const base = loadNetwork(d);
  const circleList = d.select().from(circles).orderBy(asc(circles.sort)).all();
  const { places } = placesData(d, base);
  const allTags = [...new Set([...base.tags.values()].flat())].sort((a, b) => a.localeCompare(b));

  const scope: GatherScope = {
    city: sp.city?.trim().slice(0, 80) || null,
    circleId: circleList.some((c) => c.id === sp.circle) ? sp.circle! : null,
    tag: sp.tag?.trim().slice(0, 60) || null,
  };
  const size = Math.max(2, Math.min(12, Number.parseInt(sp.size ?? '', 10) || 6));
  const seed = Math.max(0, Number.parseInt(sp.seed ?? '', 10) || 0);
  const skip = ids(sp.skip);
  const keep = ids(sp.keep).filter((x) => !skip.includes(x));
  const res = planGathering(d, base, scope, { size, seed, skip, keep });

  const params = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const cur: Record<string, string | null> = {
      city: scope.city ?? null,
      circle: scope.circleId ?? null,
      tag: scope.tag ?? null,
      size: sp.size ? String(size) : null,
      seed: seed ? String(seed) : null,
      skip: skip.length ? skip.join(',') : null,
      keep: keep.length ? keep.join(',') : null,
      ...patch,
    };
    for (const [k, v] of Object.entries(cur)) if (v) p.set(k, v);
    const s = p.toString();
    return `/network/gather${s ? `?${s}` : ''}`;
  };
  const scopeLine = [
    scope.city ? `in ${scope.city}` : null,
    scope.circleId ? `in ${circleList.find((c) => c.id === scope.circleId)?.name}` : null,
    scope.tag ? `tagged ${scope.tag}` : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Plan a gathering"
        subtitle="A small group of people you're overdue with, picked so they'll enjoy each other: people who already know each other, share tags or work together."
      />

      <Section title="Who to pick from">
        <form action="/network/gather" className="grid gap-3 sm:grid-cols-4 sm:items-end">
          <Label text="City">
            <input
              name="city"
              defaultValue={scope.city ?? ''}
              list="gather-cities"
              placeholder="Anywhere"
              className={inputClass}
              autoComplete="off"
            />
          </Label>
          <datalist id="gather-cities">
            {places.slice(0, 200).map((p) => (
              <option key={p.key} value={p.name} />
            ))}
          </datalist>
          <Label text="Circle">
            <select name="circle" defaultValue={scope.circleId ?? ''} className={inputClass}>
              <option value="">Any circle</option>
              {circleList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Label>
          <Label text="Tag">
            <input
              name="tag"
              defaultValue={scope.tag ?? ''}
              list="gather-tags"
              placeholder="Any tag"
              className={inputClass}
              autoComplete="off"
            />
          </Label>
          <datalist id="gather-tags">
            {allTags.slice(0, 300).map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <div className="flex items-end gap-2">
            <Label text="How many">
              <select name="size" defaultValue={String(size)} className={inputClass}>
                {[3, 4, 5, 6, 7, 8, 10, 12].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </Label>
            <button className={buttonClass}>Pick</button>
          </div>
        </form>
      </Section>

      {res.picks.length < 2 ? (
        <EmptyState title="Not enough people to pick from">
          {res.pool === 0
            ? 'Nobody matches those choices. Try another city, circle or tag, or clear them.'
            : 'Only one person matches. Widen the choices to make a group.'}
        </EmptyState>
      ) : (
        <>
          <Section
            title={`Your group${scopeLine ? `, ${scopeLine}` : ''}`}
            action={
              <Link
                href={params({ seed: String(seed + 1), skip: null, keep: null })}
                className={linkButtonClass}
              >
                Shuffle
              </Link>
            }
          >
            <p className="mb-3 text-sm text-neutral-500" role="status">
              Picked from {res.pool} {res.pool === 1 ? 'person' : 'people'}
              {res.due ? `, ${res.due} of them overdue` : ''}.
            </p>
            <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {res.picks.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 text-sm">
                    <PersonLink id={p.id} name={p.name} />
                    {p.reasons.length ? (
                      <div className="text-xs text-neutral-500">{p.reasons.join(' · ')}</div>
                    ) : null}
                  </div>
                  <Link
                    href={params({
                      skip: [...skip, p.id].join(','),
                      keep: res.picks
                        .filter((x) => x.id !== p.id)
                        .map((x) => x.id)
                        .join(','),
                    })}
                    className={linkButtonClass}
                    aria-label={`Swap out ${p.name}`}
                  >
                    Swap
                  </Link>
                </li>
              ))}
            </ul>
          </Section>

          <Section title="Invite">
            <GatherPlanner people={res.picks.map((p) => ({ id: p.id, firstName: p.firstName }))} />
          </Section>
        </>
      )}
    </div>
  );
}
