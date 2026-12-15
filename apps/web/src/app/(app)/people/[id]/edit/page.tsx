import { notFound } from 'next/navigation';
import { EditPersonForm } from '@/components/person-forms';
import { archivePerson, trashPerson } from '@/server/actions';
import { allCircles, getPerson, personOptions } from '@/server/people';
import { quietButtonClass } from '@/components/ui';

export const metadata = { title: 'Edit' };

export default async function EditPersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = getPerson(id);
  if (!data) notFound();
  const p = data.person;
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-6 text-xl font-semibold">Edit {data.name}</h1>
      <EditPersonForm
        person={{
          id: p.id,
          firstName: p.firstName,
          lastName: p.lastName,
          nickname: p.nickname,
          summary: p.summary,
          howWeMet: p.howWeMet,
          metOn: p.metOn,
          introducedById: p.introducedById,
          city: p.city,
          region: p.region,
          country: p.country,
          timeZone: p.timeZone,
          circleId: p.circleId,
          cadenceDays: p.cadenceDays,
          tags: data.tags.map((t) => t.name).join(', '),
        }}
        circles={allCircles()}
        people={personOptions(id)}
        timeZones={Intl.supportedValuesOf('timeZone')}
      />
      <div className="mt-12 flex flex-wrap gap-3 border-t border-neutral-200 pt-6 dark:border-neutral-800">
        <form action={archivePerson.bind(null, id, !p.archivedAt)}>
          <button className={quietButtonClass}>{p.archivedAt ? 'Unarchive' : 'Archive'}</button>
        </form>
        <form action={trashPerson.bind(null, id)}>
          <button className={`${quietButtonClass} text-red-600`}>Move to trash</button>
        </form>
        <p className="w-full text-xs text-neutral-500">
          Archiving hides someone from lists but keeps everything. The trash can be undone too.
        </p>
      </div>
    </div>
  );
}
