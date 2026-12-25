import { notFound } from 'next/navigation';
import { EditPersonForm } from '@/components/person-forms';
import { archivePerson, trashPerson } from '@/server/actions';
import { allCircles, getPerson } from '@/server/people';
import { db } from '@/server/db';
import { fieldsForPerson } from '@/server/model/fields';
import { quietButtonClass } from '@/components/ui';
import { UndoButton } from '@/components/shell/toast';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Edit' };

export default async function EditPersonPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const data = getPerson(id);
  if (!data) notFound();
  const p = data.person;
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Edit {data.name}</h1>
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
        introducedBy={data.introducedBy}
        fields={fieldsForPerson(db(), id)}
        timeZones={Intl.supportedValuesOf('timeZone')}
      />
      <div className="mt-12 flex flex-wrap gap-3 border-t border-neutral-200 pt-6 dark:border-neutral-800">
        <form action={archivePerson.bind(null, id, !p.archivedAt)}>
          <button className={quietButtonClass}>{p.archivedAt ? 'Unarchive' : 'Archive'}</button>
        </form>
        <UndoButton
          action={trashPerson.bind(null, id)}
          then="/people"
          className={`${quietButtonClass} text-red-600 dark:text-red-400`}
        >
          Move to trash
        </UndoButton>
        <p className="w-full text-xs text-neutral-500">
          Archiving hides someone from lists but keeps everything. Moving to the trash can be
          undone.
        </p>
      </div>
    </div>
  );
}
