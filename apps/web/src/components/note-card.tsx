'use client';

import { useCallback, useState } from 'react';
import { deleteNote, pinNote } from '@/server/actions';
import { useHasDraft } from './drafts';
import { EditNoteForm } from './forms';
import { AttachButton, FileList, type FileView } from './files';
import { UndoButton } from './shell/toast';

/** A note with its menu: pin, edit, delete. The rendered markdown comes in as children. */
export function NoteCard({
  id,
  body,
  pinned,
  meta,
  files,
  children,
}: {
  id: string;
  body: string;
  pinned: boolean;
  meta: React.ReactNode;
  files?: FileView[];
  children: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const done = useCallback(() => setEditing(false), []);
  const unsaved = useHasDraft(`note:${id}`, editing);
  return (
    <article id={id} className="group scroll-mt-20">
      <div className="mb-1 flex items-center justify-between gap-2 text-xs text-neutral-500">
        <div className="flex items-center gap-1.5">{meta}</div>
        {!editing ? (
          <div
            className={`flex gap-3 opacity-100 transition ${unsaved ? '' : 'sm:opacity-0'} sm:group-focus-within:opacity-100 sm:group-hover:opacity-100`}
          >
            <button
              type="button"
              onClick={() => pinNote(id, !pinned)}
              className="hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              {pinned ? 'Unpin' : 'Pin'}
            </button>
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="hover:text-neutral-900 dark:hover:text-neutral-100"
            >
              {unsaved ? 'Edit (unsaved draft)' : 'Edit'}
            </button>
            <AttachButton noteId={id} />
            <UndoButton action={deleteNote.bind(null, id)} className="hover:text-red-600">
              Delete
            </UndoButton>
          </div>
        ) : null}
      </div>
      {editing ? <EditNoteForm id={id} body={body} onDone={done} /> : children}
      {files?.length ? <FileList files={files} className="mt-2" /> : null}
    </article>
  );
}
