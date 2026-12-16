import Link from 'next/link';
import { inArray, people } from '@crm/db';
import { fullName, timeAgo } from '@crm/core/shared';
import { PhotosLinkForm } from '@/components/photos-link';
import { Empty, Section, linkButtonClass, quietButtonClass } from '@/components/ui';
import { db } from '@/server/db';
import { photosPeople, photosStatus, type PhotosPerson } from '@/server/model/photos';
import {
  addFromPhotosAction,
  linkPhotosAction,
  resetPhotosLinkAction,
  setPhotosMeAction,
} from '@/server/photos-actions';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Photos' };

const day = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : null;

function count(p: PhotosPerson) {
  const parts = [`${p.photos} photo${p.photos === 1 ? '' : 's'}`];
  const last = day(p.last);
  if (last) parts.push(`last ${last}`);
  return parts.join(' · ');
}

/** "Link to Sarah Chen?" in one tap, through the same action as the picker. */
async function confirmLink(form: FormData) {
  'use server';
  await linkPhotosAction(undefined, form);
}

export default async function PhotosSettingsPage() {
  await requireUser();
  const d = db();
  const status = photosStatus(d);
  const all = photosPeople(d);
  const ids = [
    ...new Set(all.flatMap((p) => [p.personId, p.suggestId]).filter(Boolean)),
  ] as string[];
  const names = new Map(
    ids.length
      ? d
          .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
          .from(people)
          .where(inArray(people.id, ids))
          .all()
          .map((r) => [r.id, fullName(r)])
      : [],
  );
  const me = all.find((p) => p.id === status.me) ?? null;
  const linked = all.filter((p) => p.personId);
  const toReview = all.filter((p) => !p.personId && !p.leftOut && p.id !== status.me);
  const leftOut = all.filter((p) => p.leftOut && p.id !== status.me);

  return (
    <div className="space-y-6">
      <Section title="Apple Photos">
        <p className="max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
          The Mac app reads the names you’ve put on faces in Photos (People &amp; Pets) and links
          them to people here, so each person’s page shows how many photos you have of them and the
          last one. Names that match exactly link by themselves; you confirm the rest below. Your
          photos never leave this Mac.
        </p>
        <p className="mt-3 text-sm">
          {status.syncedAt ? (
            <>
              Last read from Photos {timeAgo(new Date(status.syncedAt))}: {status.total} named{' '}
              {status.total === 1 ? 'face' : 'faces'}, {status.linked} linked.
            </>
          ) : (
            <>
              Not set up yet. In the Mac app, open <strong>Contacts &amp; Calendar</strong> and turn
              on <strong>Apple Photos</strong>.
            </>
          )}
        </p>
      </Section>

      {status.syncedAt ? (
        <Section title="You in Photos">
          {me ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                You’re <strong>{me.name}</strong>. People’s pages show the photos you’re in
                together.
              </span>
              <form action={setPhotosMeAction}>
                <button className={linkButtonClass}>That’s not me</button>
              </form>
            </div>
          ) : (
            <Empty>
              Pick which face is you (“This is me” below) to see photos you’re in together, not just
              photos of them.
            </Empty>
          )}
        </Section>
      ) : null}

      {toReview.length ? (
        <Section title={`To review (${toReview.length})`}>
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {toReview.map((p) => (
              <li key={p.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <span className="font-medium">{p.name}</span>{' '}
                    <span className="text-xs text-neutral-500">{count(p)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <form action={addFromPhotosAction}>
                      <input type="hidden" name="photosId" value={p.id} />
                      <button className={linkButtonClass}>Add as a new person</button>
                    </form>
                    <form action={confirmLink}>
                      <input type="hidden" name="photosId" value={p.id} />
                      <input type="hidden" name="none" value="1" />
                      <button className={linkButtonClass}>Not anyone here</button>
                    </form>
                    {!me ? (
                      <form action={setPhotosMeAction}>
                        <input type="hidden" name="photosId" value={p.id} />
                        <button className={linkButtonClass}>This is me</button>
                      </form>
                    ) : null}
                  </div>
                </div>
                {p.suggestId && names.get(p.suggestId) ? (
                  <form action={confirmLink} className="flex flex-wrap items-center gap-2 text-sm">
                    <input type="hidden" name="photosId" value={p.id} />
                    <input type="hidden" name="personId" value={p.suggestId} />
                    <span className="text-neutral-600 dark:text-neutral-400">
                      Is this {names.get(p.suggestId)}?
                    </span>
                    <button className={quietButtonClass}>Yes, link them</button>
                  </form>
                ) : null}
                <PhotosLinkForm photosId={p.id} name={p.name} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {status.syncedAt ? (
        <Section title={`Linked (${linked.length})`}>
          {linked.length ? (
            <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
              {linked.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <span className="font-medium">{p.name}</span>
                    {' → '}
                    <Link href={`/people/${p.personId}`} className="hover:underline">
                      {names.get(p.personId!) ?? 'someone'}
                    </Link>{' '}
                    <span className="text-xs text-neutral-500">
                      {count(p)}
                      {p.how === 'name' ? ' · matched by name' : ''}
                    </span>
                  </div>
                  <form action={confirmLink}>
                    <input type="hidden" name="photosId" value={p.id} />
                    <input type="hidden" name="none" value="1" />
                    <button className={linkButtonClass}>
                      {p.how === 'name' ? 'Wrong person' : 'Unlink'}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No one yet.</Empty>
          )}
        </Section>
      ) : null}

      {leftOut.length ? (
        <Section title={`Left out (${leftOut.length})`}>
          <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
            {leftOut.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  {p.name} <span className="text-xs text-neutral-500">{count(p)}</span>
                </span>
                <form action={resetPhotosLinkAction}>
                  <input type="hidden" name="photosId" value={p.id} />
                  <button className={linkButtonClass}>Review again</button>
                </form>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
