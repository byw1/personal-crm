import { Section } from '@/components/ui';
import { FieldsManager } from '@/components/fields';
import { db } from '@/server/db';
import { listFieldsWithCounts } from '@/server/model/fields';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Fields' };
export const dynamic = 'force-dynamic';

/** Settings → Fields: the details you've added to everyone's page. */
export default async function FieldsPage() {
  await requireUser();
  const fields = listFieldsWithCounts(db()).map(({ id, name, kind, options, people }) => ({
    id,
    name,
    kind,
    options,
    people,
  }));
  return (
    <Section title="Your fields">
      <p className="mb-3 max-w-2xl text-sm text-neutral-500">
        Details you want to keep about people that have no place of their own, like a diet or a
        shirt size. They show under Details on each person’s page, in this order.
      </p>
      <FieldsManager fields={fields} />
    </Section>
  );
}
