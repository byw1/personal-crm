'use client';

import { createNoteAction } from '@/server/actions';
import { FormDraft } from './drafts';
import { NoteFiles } from './files';
import { ErrorText, SubmitButton, useResettingAction } from './forms';
import { MentionTextarea } from './mention-textarea';

/**
 * The new-note form on person and company pages. On its own because of the
 * file picker: forms.tsx is loaded by pages that never attach a file.
 */
export function NoteForm({
  personId,
  companyId,
  about,
}: {
  personId?: string;
  companyId?: string;
  /** Whose note it is, for the list of unfinished drafts. */
  about: string;
}) {
  const { state, run, ref, round } = useResettingAction(createNoteAction);
  return (
    <form ref={ref} action={run} id="note-form" className="space-y-2">
      {personId ? <input type="hidden" name="personId" value={personId} /> : null}
      {companyId ? <input type="hidden" name="companyId" value={companyId} /> : null}
      <MentionTextarea key={round} name="body" placeholder="Add a note…" />
      <FormDraft
        id={`note:${personId ?? companyId ?? 'new'}`}
        label={`Note about ${about}`}
        state={state}
      />
      <ErrorText state={state} />
      <div className="flex items-center justify-between">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <label className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
            <input type="checkbox" name="pinned" /> Pin to the top
          </label>
          <NoteFiles state={state} />
        </div>
        <SubmitButton>Save note</SubmitButton>
      </div>
    </form>
  );
}
