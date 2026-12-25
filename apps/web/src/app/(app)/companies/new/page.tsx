import { CompanyForm } from '@/components/person-forms';
import { requireUser } from '@/server/session';

export const metadata = { title: 'New company' };

export default async function NewCompanyPage() {
  await requireUser();
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">New company</h1>
      <CompanyForm />
    </div>
  );
}
