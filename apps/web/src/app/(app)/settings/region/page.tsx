import { headers } from 'next/headers';
import { countryFromLanguages, countryList, currentRegion, regionFor } from '@crm/core';
import { ComfortSettings } from '@/components/brand/comfort';
import { RegionForm } from '@/components/region';
import { Section } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Region & display' };
export const dynamic = 'force-dynamic';

const listCountries = () =>
  countryList().map(({ code, name }) => {
    const { country, dateOrder, hour12, weekStart } = regionFor(code)!;
    return { name, country, dateOrder, hour12, weekStart };
  });
/** The same for every visit, and slow enough (0.2s) to work out only once. */
let countries: ReturnType<typeof listCountries> | undefined;

/** Dates, times and phone numbers for your country, and how big things look. */
export default async function RegionSettingsPage() {
  await requireUser();
  const region = currentRegion();
  const browser = countryFromLanguages((await headers()).get('accept-language'));
  return (
    <div className="space-y-6">
      <Section title="Region">
        <RegionForm
          initial={{
            country: region.country,
            dateOrder: region.dateOrder,
            hour12: region.hour12,
            weekStart: region.weekStart,
          }}
          countries={(countries ??= listCountries())}
          suggested={browser}
        />
      </Section>
      <Section title="Display on this device">
        <ComfortSettings />
        <p className="mt-3 text-xs text-neutral-500">
          Changes show right away. Each phone or computer keeps its own.
        </p>
      </Section>
    </div>
  );
}
