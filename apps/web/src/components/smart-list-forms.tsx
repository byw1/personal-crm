'use client';

import { useActionState, useEffect, useState } from 'react';
import { saveSmartListAction, renameSmartListAction } from '@/server/shell-actions';
import { ErrorText, SubmitButton } from './forms';
import { useToast } from './shell/toast';
import { inputClass, linkButtonClass } from './ui';

/** "Save as smart list" under a filtered People list. */
export function SaveSmartList({
  query,
  suggestion,
  updating = false,
}: {
  query: string;
  suggestion: string;
  /** `suggestion` is an existing list, and saving under its name changes it. */
  updating?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, run] = useActionState(saveSmartListAction, undefined);
  const toast = useToast();
  useEffect(() => {
    if (state?.ok) {
      setOpen(false);
      toast.show({ message: 'Saved. It’s under Lists.' });
    }
  }, [state, toast]);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={linkButtonClass}>
        {updating ? `Save changes to “${suggestion}”` : 'Save as a smart list'}
      </button>
    );
  }
  return (
    <form action={run} className="flex w-full flex-wrap items-start gap-2 sm:w-auto">
      <input type="hidden" name="query" value={query} />
      <input
        name="name"
        defaultValue={suggestion.slice(0, 80)}
        aria-label="List name"
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        className={`${inputClass} flex-1 sm:w-56`}
      />
      <SubmitButton quiet>Save</SubmitButton>
      <button type="button" onClick={() => setOpen(false)} className={linkButtonClass}>
        Cancel
      </button>
      <div className="w-full">
        <ErrorText state={state} />
      </div>
    </form>
  );
}

/** Inline rename on the Lists page. */
export function RenameSmartList({ id, name }: { id: string; name: string }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!editing) {
    return (
      <button type="button" onClick={() => setEditing(true)} className={linkButtonClass}>
        Rename
      </button>
    );
  }
  return (
    <form
      className="flex items-center gap-2"
      action={async (form) => {
        const res = await renameSmartListAction(id, String(form.get('name') ?? ''));
        if (res?.error) setError(res.error);
        else setEditing(false);
      }}
    >
      <input
        name="name"
        defaultValue={name}
        autoFocus
        aria-label="New name"
        className={`${inputClass} w-48`}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setEditing(false);
        }}
      />
      <SubmitButton quiet>Save</SubmitButton>
      {error ? <span className="text-sm text-red-600 dark:text-red-400">{error}</span> : null}
    </form>
  );
}
