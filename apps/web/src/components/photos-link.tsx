'use client';

import { useActionState } from 'react';
import { linkPhotosAction } from '@/server/photos-actions';
import { PersonPicker } from './person-picker';
import { quietButtonClass } from './ui';

/** Link a face from Apple Photos to someone: type a name, press Link. */
export function PhotosLinkForm({ photosId, name }: { photosId: string; name: string }) {
  const [state, action, pending] = useActionState(linkPhotosAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="photosId" value={photosId} />
      <div className="min-w-48 flex-1">
        <PersonPicker name="personId" label={`Who is ${name}?`} placeholder="Type a name" />
      </div>
      <button className={quietButtonClass} disabled={pending}>
        Link
      </button>
      {state?.error ? (
        <p role="alert" className="w-full text-sm text-red-600 dark:text-red-400">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
