'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '@crm/core/files';
import type { FileHome } from '@/lib/upload';
import type { ActionState } from '@/server/actions';
import { trashFileAction } from '@/server/file-actions';
import { UndoButton, useToast } from './shell/toast';
import { linkButtonClass } from './ui';

/** Files and photos: the card on a person's page, and the ones on notes. */

export interface FileView {
  id: string;
  name: string;
  mime: string;
  size: number;
  hasThumb: boolean;
  noteId: string | null;
}

function useUpload() {
  const [busy, setBusy] = useState(0);
  const toast = useToast();
  const router = useRouter();
  const upload = async (home: FileHome, files: File[], prefix = '') => {
    if (files.length === 0) return;
    setBusy((n) => n + files.length);
    // Loaded when it's first needed, which can fail like the upload itself.
    const problems = await import('@/lib/upload').then(
      (m) => m.uploadFiles(home, files),
      () => ['Couldn’t add that. The app can’t be reached right now.'],
    );
    setBusy((n) => n - files.length);
    router.refresh();
    if (problems.length > 0) toast.show({ message: prefix + problems.join(' ') });
  };
  return { upload, busy };
}

const uploading = (n: number) => (n === 1 ? 'Adding a file…' : `Adding ${n} files…`);

/** A button that opens the file picker. */
function PickFiles({
  onPick,
  children,
  className,
  disabled,
  inputLabel,
}: {
  onPick: (files: File[]) => void;
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
  inputLabel: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        className={className}
      >
        {children}
      </button>
      {/* No name, so a form around it never sends the bytes itself. */}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label={inputLabel}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          onPick(files);
        }}
      />
    </>
  );
}

function RemoveFile({ file, className }: { file: FileView; className: string }) {
  return (
    <UndoButton
      action={trashFileAction.bind(null, file.id)}
      label={`Remove ${file.name}`}
      className={className}
    >
      ×
    </UndoButton>
  );
}

/** Pictures as a grid, the rest as rows. */
export function FileList({
  files,
  className = '',
  markNotes = false,
}: {
  files: FileView[];
  className?: string;
  /** Say which ones came with a note. */
  markNotes?: boolean;
}) {
  const pictures = files.filter((f) => f.hasThumb);
  const rest = files.filter((f) => !f.hasThumb);
  return (
    <div className={`space-y-2 ${className}`}>
      {pictures.length > 0 ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">
          {pictures.map((f) => (
            <li key={f.id} className="group/file relative">
              <a
                href={`/api/files/${f.id}`}
                target="_blank"
                rel="noreferrer"
                title={f.name}
                className="block overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/files/${f.id}?thumb=1`}
                  alt={f.name}
                  loading="lazy"
                  className="aspect-square w-full bg-neutral-100 object-cover dark:bg-neutral-900"
                />
              </a>
              <RemoveFile
                file={f}
                className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-neutral-900/80 text-sm text-white transition hover:bg-neutral-900 sm:opacity-0 sm:focus-visible:opacity-100 sm:group-focus-within/file:opacity-100 sm:group-hover/file:opacity-100"
              />
            </li>
          ))}
        </ul>
      ) : null}
      {rest.length > 0 ? (
        <ul className="space-y-1 text-sm">
          {rest.map((f) => (
            <li key={f.id} className="flex items-baseline gap-2">
              <a
                href={`/api/files/${f.id}`}
                target="_blank"
                rel="noreferrer"
                title={f.name}
                className="min-w-0 truncate font-medium hover:underline"
              >
                {f.name}
              </a>
              <span className="shrink-0 text-xs text-neutral-500">
                {formatBytes(f.size)}
                {markNotes && f.noteId ? ' · on a note' : ''}
              </span>
              <RemoveFile
                file={f}
                className="ml-auto shrink-0 px-1 text-neutral-500 hover:text-red-600 dark:hover:text-red-400"
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Everything attached to someone, with a button and a drop area to add more. */
export function FilesCard({ personId, files }: { personId: string; files: FileView[] }) {
  const { upload, busy } = useUpload();
  const [over, setOver] = useState(false);
  const isFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  return (
    <div
      onDragOver={(e) => {
        if (!isFiles(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!isFiles(e)) return;
        e.preventDefault();
        setOver(false);
        void upload({ personId }, [...e.dataTransfer.files]);
      }}
      className={
        over ? 'rounded-lg outline-dashed outline-2 outline-offset-4 outline-accent-500' : ''
      }
    >
      {files.length > 0 ? <FileList files={files} className="mb-3" markNotes /> : null}
      <PickFiles
        onPick={(picked) => void upload({ personId }, picked)}
        disabled={busy > 0}
        className={linkButtonClass}
        inputLabel="Files to add"
      >
        {busy ? uploading(busy) : '+ Add files or photos'}
      </PickFiles>
    </div>
  );
}

/** In a note's menu: attach files to a note that's already there. */
export function AttachButton({ noteId }: { noteId: string }) {
  const { upload, busy } = useUpload();
  return (
    <PickFiles
      onPick={(picked) => void upload({ noteId }, picked)}
      disabled={busy > 0}
      className="hover:text-neutral-900 dark:hover:text-neutral-100"
      inputLabel="Files for this note"
    >
      {busy ? uploading(busy) : 'Attach'}
    </PickFiles>
  );
}

/**
 * In the new-note form: choose files now, and they're sent once the note is
 * saved (`state.id` is the new note).
 */
export function NoteFiles({ state }: { state: ActionState }) {
  const [picked, setPicked] = useState<File[]>([]);
  const { upload, busy } = useUpload();
  const latest = useRef({ picked, upload });
  latest.current = { picked, upload };
  useEffect(() => {
    if (!state?.ok || !state.id) return;
    const files = latest.current.picked;
    if (files.length === 0) return;
    setPicked([]);
    void latest.current.upload({ noteId: state.id }, files, 'Your note is saved. ');
  }, [state]);
  return (
    <>
      <PickFiles
        onPick={(more) => setPicked((p) => [...p, ...more])}
        disabled={busy > 0}
        className={linkButtonClass}
        inputLabel="Files for the new note"
      >
        {busy ? uploading(busy) : '+ Attach files'}
      </PickFiles>
      {picked.map((f, i) => (
        <span
          key={`${i}-${f.name}`}
          className="flex max-w-full items-center gap-1 rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs dark:bg-neutral-800"
        >
          <span className="max-w-40 truncate">{f.name}</span>
          <button
            type="button"
            aria-label={`Don’t attach ${f.name}`}
            onClick={() => setPicked((p) => p.filter((_, j) => j !== i))}
            className="px-0.5 text-neutral-600 hover:text-red-600 dark:text-neutral-300 dark:hover:text-red-400"
          >
            ×
          </button>
        </span>
      ))}
    </>
  );
}
