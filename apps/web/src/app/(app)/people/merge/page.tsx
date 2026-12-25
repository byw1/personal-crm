import Link from 'next/link';
import { notFound } from 'next/navigation';
import { circles, contactMethods, eq, people } from '@crm/db';
import { formatPartialDate, fullName } from '@crm/core';
import { db } from '@/server/db';
import { mergeAction } from '@/server/data-actions';
import { MERGE_FIELDS, type MergeField } from '@/server/model/mutations';
import { buttonClass, linkButtonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Merge' };

type Search = Promise<Record<string, string | undefined>>;

const LABELS: Record<MergeField, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  nickname: 'Nickname',
  summary: 'Summary',
  howWeMet: 'How you met',
  metOn: 'When you met',
  introducedById: 'Introduced by',
  city: 'City',
  region: 'Region',
  country: 'Country',
  timeZone: 'Time zone',
  circleId: 'Circle',
  cadenceDays: 'Check-in every',
};

export default async function MergePage({ searchParams }: { searchParams: Search }) {
  await requireUser();
  const sp = await searchParams;
  const load = (id: string | undefined) =>
    id ? db().select().from(people).where(eq(people.id, id)).get() : undefined;
  const keep = load(sp.keep);
  const drop = load(sp.drop);
  if (!keep || !drop || keep.id === drop.id) notFound();

  const circleName = new Map(
    db()
      .select()
      .from(circles)
      .all()
      .map((c) => [c.id, c.name]),
  );
  const show = (f: MergeField, v: unknown): string => {
    if (v === null || v === undefined || v === '') return '';
    if (f === 'circleId') return circleName.get(String(v)) ?? '';
    if (f === 'introducedById') {
      const p = load(String(v));
      return p ? fullName(p) : '';
    }
    if (f === 'metOn') return formatPartialDate(String(v)) ?? String(v);
    if (f === 'cadenceDays') return Number(v) === 0 ? 'Never' : `${v} days`;
    return String(v);
  };
  const differing = MERGE_FIELDS.filter(
    (f) => show(f, keep[f]) && show(f, drop[f]) && show(f, keep[f]) !== show(f, drop[f]),
  );
  const detailCount = (id: string) =>
    db().select().from(contactMethods).where(eq(contactMethods.personId, id)).all().length;

  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/people/duplicates" className={linkButtonClass}>
        ← Duplicates
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">
        Merge {fullName(drop)} into {fullName(keep)}
      </h1>
      <p className="mb-6 mt-1 text-sm text-neutral-500">
        One person stays, with everything from both: {detailCount(keep.id) + detailCount(drop.id)}{' '}
        contact details (repeats dropped), and all notes, touches, dates, jobs, tags and
        relationships. This can’t be undone.{' '}
        <Link href={`/people/merge?keep=${drop.id}&drop=${keep.id}`} className="underline">
          Keep {fullName(drop)} instead
        </Link>
      </p>
      <form action={mergeAction} className="space-y-4">
        <input type="hidden" name="keep" value={keep.id} />
        <input type="hidden" name="drop" value={drop.id} />
        {differing.length ? (
          <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
            <p className="border-b border-neutral-200 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:border-neutral-800">
              Where they differ, pick one
            </p>
            {differing.map((f) => (
              <fieldset
                key={f}
                className="grid gap-2 border-b border-neutral-100 px-4 py-3 last:border-0 dark:border-neutral-800 sm:grid-cols-[8rem_1fr_1fr]"
              >
                <legend className="sr-only">{LABELS[f]}</legend>
                <span className="text-sm text-neutral-500">{LABELS[f]}</span>
                {(['keep', 'drop'] as const).map((side) => (
                  <label key={side} className="flex items-start gap-2 text-sm">
                    <input
                      type="radio"
                      name={`take.${f}`}
                      value={side}
                      defaultChecked={side === 'keep'}
                      className="mt-1"
                    />
                    <span className="whitespace-pre-line">
                      {show(f, (side === 'keep' ? keep : drop)[f])}
                    </span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        ) : (
          <p className="text-sm text-neutral-500">
            No conflicting fields. Anything only one of them has is kept.
          </p>
        )}
        <div className="flex items-center gap-3">
          <button className={buttonClass}>Merge into {fullName(keep)}</button>
          <Link href="/people/duplicates" className={linkButtonClass}>
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
