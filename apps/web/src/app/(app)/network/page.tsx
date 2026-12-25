import Link from 'next/link';
import { layoutGraph, tieLabel } from '@crm/core/shared';
import { db } from '@/server/db';
import { ALL_LINK_KINDS, graphData, loadNetwork, type LinkKind } from '@/server/model/network';
import { GraphView } from '@/components/network/graph-view';
import { PersonPicker } from '@/components/person-picker';
import {
  CircleBadge,
  EmptyState,
  PageHeader,
  PersonLink,
  Section,
  Tip,
  buttonClass,
  chipClass,
  linkButtonClass,
} from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Network' };

const KIND_LABEL: Record<LinkKind, string> = {
  relationship: 'Relationships',
  together: 'Seen together',
  introduced: 'Introductions',
  work: 'Work',
};

const W = 800;
const H = 560;

/** The network graph: everyone's links, or the circle around one person. */
export default async function NetworkPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const sp = await searchParams;
  const picked = (sp.kinds ?? '')
    .split(',')
    .filter((k): k is LinkKind => (ALL_LINK_KINDS as string[]).includes(k));
  const kinds = picked.length ? picked : ALL_LINK_KINDS;
  const base = loadNetwork(db());
  const data = graphData(base, { focusId: sp.focus ?? null, kinds });
  const pos = layoutGraph(
    data.nodes.map((n) => ({ id: n.id, pinned: n.focus })),
    data.edges.map((e) => ({ a: e.a, b: e.b, weight: e.strength })),
    { width: W, height: H, pad: 36, minDist: 30 },
  );
  // Only what the drawing uses, to a tenth of a pixel: it's sent to the browser.
  const px = (v: number) => Math.round(v * 10) / 10;
  const drawn = data.nodes.map(({ id, name, initials, color, degree, focus }) => {
    const { x, y } = pos.get(id)!;
    return { id, name, initials, color, degree, focus, x: px(x), y: px(y) };
  });
  const edges = data.edges.map(({ a, b, strength, label }) => ({
    a,
    b,
    strength: Math.round(strength * 100) / 100,
    label,
  }));
  const kindsQuery =
    picked.length && picked.length < ALL_LINK_KINDS.length ? `&kinds=${picked.join(',')}` : '';
  const toggle = (k: LinkKind) => {
    const on = new Set(kinds);
    if (on.has(k)) on.delete(k);
    else on.add(k);
    const list = ALL_LINK_KINDS.filter((x) => on.has(x));
    const params = new URLSearchParams();
    if (data.focus) params.set('focus', data.focus.id);
    if (list.length && list.length < ALL_LINK_KINDS.length) params.set('kinds', list.join(','));
    const qs = params.toString();
    return `/network${qs ? `?${qs}` : ''}`;
  };
  const focus = data.focus;
  const company = focus
    ? ((base.jobs.get(focus.id) ?? []).find((j) => j.current)?.company ?? null)
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={focus ? `${focus.name}’s network` : 'Your network'}
        subtitle={
          focus
            ? `${data.links.length} ${data.links.length === 1 ? 'link' : 'links'}. Tap anyone to move the centre to them.`
            : `How the people you know know each other: ${data.connected} people with at least one link. Tap anyone to centre on them.`
        }
        actions={
          focus ? (
            <Link
              href={`/network${kindsQuery ? `?${kindsQuery.slice(1)}` : ''}`}
              className={linkButtonClass}
            >
              Whole network
            </Link>
          ) : null
        }
      />

      <form action="/network" className="flex flex-wrap items-end gap-2">
        <div className="w-full max-w-xs">
          <PersonPicker name="focus" label="Centre on someone" placeholder="Centre on someone…" />
        </div>
        {kindsQuery ? <input type="hidden" name="kinds" value={picked.join(',')} /> : null}
        <button className={buttonClass}>Explore</button>
      </form>

      <div
        className="flex flex-wrap items-center gap-2 text-sm"
        role="group"
        aria-label="Kinds of links"
      >
        <span className="text-neutral-500">Show:</span>
        {ALL_LINK_KINDS.map((k) => (
          <Link
            key={k}
            href={toggle(k)}
            className={chipClass(kinds.includes(k))}
            aria-pressed={kinds.includes(k)}
            role="button"
          >
            {KIND_LABEL[k]}
          </Link>
        ))}
      </div>

      {drawn.length < 2 ? (
        <EmptyState title={focus ? `No links for ${focus.firstName} yet` : 'No links yet'}>
          Links come from relationships on someone&apos;s page (partner, friend, colleague), touches
          with more than one person (a dinner, a group call), who introduced whom, and people who
          work at the same company.
        </EmptyState>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-card dark:border-neutral-800 dark:bg-neutral-950">
          <GraphView
            nodes={drawn}
            edges={edges}
            width={W}
            height={H}
            hrefFor={kindsQuery}
            label={
              focus
                ? `Network graph around ${focus.name}, ${drawn.length} people`
                : `Network graph of your ${drawn.length} best-connected people`
            }
          />
        </div>
      )}

      {focus ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Section title="About them">
            <div className="space-y-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <PersonLink id={focus.id} name={focus.name} />
                <CircleBadge circle={focus.circle} />
                <span className="text-xs text-neutral-500">{tieLabel(focus.tie)} tie</span>
              </div>
              {focus.city ? <div className="text-neutral-500">Lives in {focus.city}</div> : null}
              <div className="flex flex-wrap gap-3 pt-1">
                {company ? (
                  <Link
                    href={`/network/intros?q=${encodeURIComponent(company)}`}
                    className={linkButtonClass}
                  >
                    Who else knows {company}
                  </Link>
                ) : null}
                {focus.city ? (
                  <Link
                    href={`/network/places?city=${encodeURIComponent(focus.city)}`}
                    className={linkButtonClass}
                  >
                    Others in {focus.city}
                  </Link>
                ) : null}
                <Link href={`/network/gather?keep=${focus.id}`} className={linkButtonClass}>
                  Plan a get-together
                </Link>
              </div>
            </div>
          </Section>
          <Section title={`Links (${data.links.length})`}>
            {data.links.length === 0 ? (
              <Tip tip="Add a relationship on their page, or log a touch with them and someone else." />
            ) : (
              <ul className="max-h-72 space-y-1.5 overflow-y-auto text-sm">
                {data.links.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-baseline gap-x-2">
                    <Link
                      href={`/network?focus=${l.id}${kindsQuery}`}
                      className="font-medium hover:underline"
                    >
                      {l.name}
                    </Link>
                    <span className="text-xs text-neutral-500">{l.label}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      ) : null}
    </div>
  );
}
