'use client';

import { useState, useTransition } from 'react';
import { setRegion, type DateOrder, type Region, type WeekStart } from '@crm/core/shared';
import { saveRegionAction } from '@/server/region-actions';
import { Label, buttonClass, inputClass, linkButtonClass } from './ui';

/**
 * Gives the browser the same region the server used. Set while rendering, not
 * in an effect, so the first paint of everything inside already agrees.
 */
export function RegionProvider({
  region,
  children,
}: {
  region: Region;
  children: React.ReactNode;
}) {
  if (typeof window !== 'undefined') setRegion(region);
  return children;
}

const ORDERS: { value: DateOrder; label: string }[] = [
  { value: 'mdy', label: 'Mar 4, 2026' },
  { value: 'dmy', label: '4 Mar 2026' },
  { value: 'ymd', label: '2026 Mar 4' },
];

type Usual = Pick<Region, 'country' | 'dateOrder' | 'hour12' | 'weekStart'>;

export function RegionForm({
  initial,
  countries,
  suggested,
}: {
  initial: Usual;
  /** Every country, with what's usual there. */
  countries: (Usual & { name: string })[];
  /** The country this browser is set to, offered while another one is picked. */
  suggested: string | null;
}) {
  const [s, setS] = useState<Usual>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // A new country brings its usual formats; each can still be changed after.
  const pick = (country: string) => {
    const c = countries.find((x) => x.country === country);
    if (c)
      setS({
        country: c.country,
        dateOrder: c.dateOrder,
        hour12: c.hour12,
        weekStart: c.weekStart,
      });
  };
  const save = () =>
    start(async () => {
      const r = await saveRegionAction(s);
      if (r.ok) window.location.reload();
      else setError(r.error);
    });
  const other = s.country === suggested ? null : countries.find((c) => c.country === suggested);
  return (
    <div className="space-y-4">
      <Label
        text="Country"
        hint="Phone numbers without a country code are read as numbers from here."
      >
        <select
          className={inputClass}
          value={s.country}
          onChange={(e) => pick(e.target.value)}
          autoComplete="country"
        >
          {countries.map((c) => (
            <option key={c.country} value={c.country}>
              {c.name}
            </option>
          ))}
        </select>
      </Label>
      {other ? (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          This browser is set to {other.name}.{' '}
          <button type="button" className={linkButtonClass} onClick={() => pick(other.country)}>
            Use {other.name}
          </button>
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Label text="Dates">
          <select
            className={inputClass}
            value={s.dateOrder}
            onChange={(e) => setS({ ...s, dateOrder: e.target.value as DateOrder })}
          >
            {ORDERS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Label>
        <Label text="Times">
          <select
            className={inputClass}
            value={s.hour12 ? '12' : '24'}
            onChange={(e) => setS({ ...s, hour12: e.target.value === '12' })}
          >
            <option value="12">3:30 PM</option>
            <option value="24">15:30</option>
          </select>
        </Label>
        <Label text="Weeks start on">
          <select
            className={inputClass}
            value={s.weekStart}
            onChange={(e) => setS({ ...s, weekStart: Number(e.target.value) as WeekStart })}
          >
            <option value={1}>Monday</option>
            <option value={0}>Sunday</option>
            <option value={6}>Saturday</option>
          </select>
        </Label>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" className={buttonClass} onClick={save} disabled={pending}>
          Save
        </button>
        {error ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
