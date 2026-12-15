import { NewPersonForm } from '@/components/person-forms';
import { allCircles, personOptions } from '@/server/people';

export const metadata = { title: 'New person' };

export default function NewPersonPage() {
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">New person</h1>
      <p className="mb-6 text-sm text-neutral-500">
        Only the first name is needed. Add the rest whenever.
      </p>
      <NewPersonForm circles={allCircles()} people={personOptions()} />
    </div>
  );
}
