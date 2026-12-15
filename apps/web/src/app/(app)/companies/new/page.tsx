import { CompanyForm } from '@/components/person-forms';

export const metadata = { title: 'New company' };

export default function NewCompanyPage() {
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">New company</h1>
      <CompanyForm />
    </div>
  );
}
