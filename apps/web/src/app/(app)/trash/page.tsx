import Link from 'next/link';
import { timeAgo } from '@crm/core';
import { db } from '@/server/db';
import { listTrash, type TrashKind } from '@/server/model/trash';
import { emptyTrashAction, purgeItem, restoreItem } from '@/server/shell-actions';
import { Tip, linkButtonClass, quietButtonClass } from '@/components/ui';
import { UndoButton } from '@/components/shell/toast';
import { TwoStepButton } from '@/components/shell/two-step-button';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Trash' };

const KIND_LABEL: Record<TrashKind, string> = {
  person: 'Person',
  company: 'Company',
  note: 'Note',
  touch: 'Touch',
  file: 'File',
  field: 'Custom field',
};

export default async function TrashPage() {
  await requireUser();
  const items = listTrash(db());
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Trash</h1>
          <p className="mt-1 text-sm text-neutral-500">
            Deleted people, companies, notes, touches, files and custom fields wait here until you
            restore them or delete them for good.
          </p>
        </div>
        {items.length > 0 ? (
          <TwoStepButton
            action={emptyTrashAction}
            armedText={`Tap again to delete ${items.length} for good`}
            className={`${quietButtonClass} text-red-600 dark:text-red-400`}
          >
            Empty trash ({items.length})
          </TwoStepButton>
        ) : null}
      </div>
      {items.length === 0 ? (
        <Tip tip="The trash is empty. Deleted people, companies, notes, touches, files and custom fields wait here until you empty it, and ⌘Z (or Undo on the toast) brings back the last thing right away." />
      ) : (
        <ul className="-mx-4 divide-y divide-neutral-200 border-y border-neutral-200 bg-white sm:mx-0 sm:rounded-xl sm:border dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
          {items.map((i) => (
            <li key={`${i.kind}:${i.id}`} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] uppercase tracking-wide text-neutral-500 dark:bg-neutral-800">
                    {KIND_LABEL[i.kind]}
                  </span>
                  {i.href && (i.kind === 'person' || i.kind === 'company') ? (
                    <Link href={i.href} className="truncate font-medium hover:underline">
                      {i.title}
                    </Link>
                  ) : (
                    <span className="truncate font-medium">{i.title}</span>
                  )}
                </div>
                <p className="truncate text-sm text-neutral-500">
                  {[i.detail, `deleted ${timeAgo(i.deletedAt)}`].filter(Boolean).join(' · ')}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <UndoButton
                  action={restoreItem.bind(null, i.kind, i.id)}
                  className={quietButtonClass}
                >
                  Restore
                </UndoButton>
                <TwoStepButton
                  action={purgeItem.bind(null, i.kind, i.id)}
                  armedText="Tap again"
                  className={`${linkButtonClass} hover:text-red-600`}
                >
                  Delete forever
                </TwoStepButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
