import Link from 'next/link';
import { formatDayRange, parseDay, placeKey, timeAgo, todayIn, tripText } from '@crm/core/shared';
import { db } from '@/server/db';
import { loadNetwork, placesData, travelData, upcomingTrips } from '@/server/model/network';
import { WorldMap } from '@/components/network/world-map';
import { DraftDisclosure } from '@/components/network/draft-box';
import { HomeCityForm, RemoveTripButton, SaveTripButton } from '@/components/network/trip-forms';
import {
  EmptyState,
  HealthDot,
  Label,
  PageHeader,
  PersonLink,
  Section,
  Tip,
  buttonClass,
  inputClass,
  linkButtonClass,
} from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Places & travel' };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where people are, and travel mode: who to see on a trip, with drafted texts. */
export default async function PlacesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const sp = await searchParams;
  const d = db();
  const now = new Date();
  const today = todayIn();
  const base = loadNetwork(d, now);
  const { places, unplaced, home } = placesData(d, base);
  const trips = upcomingTrips(d, base, today);
  const city = (sp.city ?? '').trim().slice(0, 80);
  const from = sp.from && parseDay(sp.from) ? sp.from : null;
  const to = sp.to && parseDay(sp.to) && (!from || sp.to >= from) ? sp.to : null;
  const showAll = sp.all === '1';
  const travel = city ? travelData(d, base, city, { limit: showAll ? 150 : 30 }) : null;
  const saved = trips.some(
    (t) => t.source === 'manual' && placeKey(t.city) === placeKey(city) && t.startOn === from,
  );
  const mapped = places.filter(
    (p): p is typeof p & { lat: number; lon: number } => p.lat != null && p.lon != null,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Places & travel"
        subtitle={
          places.length
            ? `${plural(places.length, 'city', 'cities')} where people you know live. Going somewhere? See who's there and send a text.`
            : 'Add a city to people’s records and this fills in.'
        }
      />

      <Section title="Plan a trip" id="plan">
        <form
          action="/network/places#travel"
          className="grid gap-3 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end"
        >
          <Label text="Where to">
            <input
              name="city"
              defaultValue={city}
              list="trip-cities"
              required
              placeholder="Austin"
              className={inputClass}
              autoComplete="off"
            />
          </Label>
          <datalist id="trip-cities">
            {places.slice(0, 200).map((p) => (
              <option key={p.key} value={p.name} />
            ))}
          </datalist>
          <Label text="Arrive">
            <input type="date" name="from" defaultValue={from ?? ''} className={inputClass} />
          </Label>
          <Label text="Leave">
            <input type="date" name="to" defaultValue={to ?? ''} className={inputClass} />
          </Label>
          <button className={buttonClass}>Who&apos;s there?</button>
        </form>
      </Section>

      {trips.length ? (
        <Section title="Coming up">
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {trips.map((t) => (
              <li
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 text-sm">
                  <span className="font-medium">{t.city}</span>{' '}
                  <span className="text-neutral-500">{formatDayRange(t.startOn, t.endOn)}</span>
                  <div className="text-xs text-neutral-500">
                    {t.people
                      ? `${plural(t.people, 'person', 'people')} there${t.due ? `, ${t.due} overdue` : ''}`
                      : 'Nobody you know lives there yet'}
                    {t.source === 'calendar'
                      ? ` · from your calendar${t.titles[0] ? `: ${t.titles[0]}` : ''}`
                      : ''}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Link
                    href={`/network/places?city=${encodeURIComponent(t.city)}&from=${t.startOn}${t.endOn ? `&to=${t.endOn}` : ''}#travel`}
                    className="text-sm font-medium text-accent-700 hover:underline dark:text-accent-400"
                  >
                    See who&apos;s there
                  </Link>
                  <RemoveTripButton id={t.id} calendar={t.source === 'calendar'} />
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {travel ? (
        <Section
          id="travel"
          title={`${travel.city}${from ? `, ${formatDayRange(from, to)}` : ''}`}
          action={
            from && saved ? (
              <span className="text-neutral-500">Trip saved</span>
            ) : from ? (
              <SaveTripButton city={travel.city} startOn={from} endOn={to} />
            ) : null
          }
        >
          {travel.people.length === 0 ? (
            <Tip
              tip={`Nobody you know lives in ${travel.city} yet. Add a city to people's records (Edit, then Where they live) and they'll show up here.`}
            />
          ) : (
            <>
              <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400" role="status">
                {plural(travel.total, 'person', 'people')}
                {travel.due ? `, ${travel.due} overdue` : ''}
                {travel.nearby ? ` (${travel.nearby} nearby)` : ''}. Overdue first.
              </p>
              <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {travel.people.map((p) => (
                  <li key={p.id} className="py-2.5 first:pt-0 last:pb-0" data-nav-item>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                      <HealthDot health={p.health} />
                      <PersonLink id={p.id} name={p.name} />
                      <span className="text-xs text-neutral-500">
                        {p.nearKm != null ? `${p.city}, ${p.nearKm} km away · ` : ''}
                        {p.lastTouchAt
                          ? `last in touch ${timeAgo(p.lastTouchAt, now)}`
                          : 'never logged'}
                      </span>
                    </div>
                    <DraftDisclosure
                      label={`Text to ${p.name}`}
                      phone={p.phone}
                      rows={3}
                      text={tripText({
                        first: p.firstName,
                        city: travel.city,
                        startOn: from,
                        endOn: to,
                      })}
                    />
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap gap-3 text-sm">
                {!showAll && travel.total > travel.people.length ? (
                  <Link
                    href={`/network/places?city=${encodeURIComponent(city)}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}&all=1#travel`}
                    className={linkButtonClass}
                  >
                    Show {Math.min(150, travel.total)} of {travel.total}
                  </Link>
                ) : null}
                <Link
                  href={`/network/gather?city=${encodeURIComponent(travel.city)}`}
                  className={linkButtonClass}
                >
                  Get a group together in {travel.city}
                </Link>
              </div>
            </>
          )}
        </Section>
      ) : null}

      {places.length === 0 ? (
        <EmptyState title="No places yet">
          Add where people live on their page (Edit, then Where they live), or import contacts with
          addresses. Then you&apos;ll see them on the map and in travel mode.
        </EmptyState>
      ) : (
        <>
          {mapped.length ? (
            <div className="overflow-hidden rounded-2xl border border-neutral-200 bg-white p-2 shadow-card dark:border-neutral-800 dark:bg-neutral-950">
              <WorldMap places={mapped} selected={travel?.key ?? null} />
              <p className="px-2 pb-1 text-xs text-neutral-500">
                Bubble size is how many people live there; orange means someone there is overdue.
                {mapped.length < places.length
                  ? ` ${plural(places.length - mapped.length, 'city', 'cities')} couldn't be placed on the map.`
                  : ''}
              </p>
            </div>
          ) : null}

          <Section title="Cities">
            <ul className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {places.slice(0, 60).map((p) => (
                <li key={p.key} className="flex items-baseline justify-between gap-2">
                  <Link
                    href={`/network/places?city=${encodeURIComponent(p.name)}#travel`}
                    className="min-w-0 truncate font-medium hover:underline"
                  >
                    {p.name}
                    {p.region || p.country ? (
                      <span className="font-normal text-neutral-500">
                        , {[p.region, p.country].filter(Boolean).join(', ')}
                      </span>
                    ) : null}
                  </Link>
                  <span className="shrink-0 text-xs tabular-nums text-neutral-500">
                    {p.count}
                    {p.due ? ` · ${p.due} due` : ''}
                  </span>
                </li>
              ))}
            </ul>
            {places.length > 60 ? (
              <p className="mt-3 text-xs text-neutral-500">
                And {places.length - 60} more. Type one under Plan a trip.
              </p>
            ) : null}
            {unplaced ? (
              <p className="mt-3 text-xs text-neutral-500">
                {plural(unplaced, 'person', 'people')} with no city yet.
              </p>
            ) : null}
          </Section>

          <Section title="Home">
            <p className="mb-3 text-sm text-neutral-500">
              Trips found on your calendar skip your home city. The Mac app looks 60 days ahead for
              events in cities where people you know live.
            </p>
            <HomeCityForm home={home} cities={places.slice(0, 200).map((p) => p.name)} />
          </Section>
        </>
      )}
    </div>
  );
}
