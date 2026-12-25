import { notFound } from 'next/navigation';
import { CompanyForm } from '@/components/person-forms';
import { archiveCompany, trashCompany } from '@/server/actions';
import { getCompany } from '@/server/companies';
import { quietButtonClass } from '@/components/ui';
import { UndoButton } from '@/components/shell/toast';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Edit company' };

export default async function EditCompanyPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const data = getCompany(id);
  if (!data) notFound();
  const c = data.company;
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Edit {c.name}</h1>
      <CompanyForm company={c} />
      <div className="mt-12 flex gap-3 border-t border-neutral-200 pt-6 dark:border-neutral-800">
        <form action={archiveCompany.bind(null, id, !c.archivedAt)}>
          <button className={quietButtonClass}>{c.archivedAt ? 'Unarchive' : 'Archive'}</button>
        </form>
        <UndoButton
          action={trashCompany.bind(null, id)}
          then="/companies"
          className={`${quietButtonClass} text-red-600 dark:text-red-400`}
        >
          Move to trash
        </UndoButton>
      </div>
    </div>
  );
}
