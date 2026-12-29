/**
 * Files and photos on people and notes. The bytes sit in `file_data`; only
 * `readFile` and `readThumb` touch them, so listing files stays quick however
 * big they are.
 */
import {
  and,
  desc,
  eq,
  fileData,
  files,
  inArray,
  isNull,
  notes,
  or,
  people,
  sql,
  type Database,
} from '@crm/db';
import {
  cleanFileName,
  formatBytes,
  MAX_FILE_BYTES,
  MAX_THUMB_BYTES,
  sniffMime,
} from '@crm/core/shared';
import { InputError } from './mutations';

export interface FileInfo {
  id: string;
  name: string;
  mime: string;
  size: number;
  hasThumb: boolean;
  /** Set when it's attached to a note. */
  noteId: string | null;
  createdAt: Date;
}

const INFO = {
  id: files.id,
  name: files.name,
  mime: files.mime,
  size: files.size,
  hasThumb: files.hasThumb,
  noteId: files.noteId,
  createdAt: files.createdAt,
};

export interface NewFile {
  /** Exactly one of these. */
  personId?: string | null;
  noteId?: string | null;
  name: string;
  /** What the browser called it; only a hint. */
  mime?: string;
  data: Buffer;
  thumb?: Buffer | null;
}

export function addFile(db: Database, input: NewFile): string {
  const { personId, noteId, data } = input;
  if (!personId === !noteId) throw new InputError('Attach it to one person or one note.');
  if (data.length === 0) throw new InputError('That file is empty.');
  if (data.length > MAX_FILE_BYTES) {
    throw new InputError(`Files can be up to ${formatBytes(MAX_FILE_BYTES)}.`);
  }
  const claimed = /^[\w.+-]+\/[\w.+-]+$/.test(input.mime ?? '') ? input.mime! : '';
  const mime =
    sniffMime(data) ??
    // Said to be a picture or PDF but isn't one: don't take its word for it.
    (/^image\/|pdf|html|xml|script/i.test(claimed) ? '' : claimed);
  const thumb =
    input.thumb && input.thumb.length <= MAX_THUMB_BYTES && sniffMime(input.thumb) === 'image/jpeg'
      ? input.thumb
      : null;
  return db.transaction((tx) => {
    const t = tx as unknown as Database;
    const home = personId
      ? t.select({ id: people.id }).from(people).where(eq(people.id, personId)).get()
      : t.select({ id: notes.id }).from(notes).where(eq(notes.id, noteId!)).get();
    if (!home) throw new InputError(`That ${personId ? 'person' : 'note'} is gone.`);
    const id = t
      .insert(files)
      .values({
        personId: personId || null,
        noteId: noteId || null,
        name: cleanFileName(input.name),
        mime: mime || 'application/octet-stream',
        size: data.length,
        hasThumb: !!thumb,
      })
      .returning({ id: files.id })
      .get().id;
    t.insert(fileData).values({ fileId: id, data, thumb }).run();
    return id;
  });
}

export function getFile(db: Database, id: string) {
  return db.select().from(files).where(eq(files.id, id)).get() ?? null;
}

export function readFile(db: Database, id: string): Buffer | null {
  return (
    db.select({ data: fileData.data }).from(fileData).where(eq(fileData.fileId, id)).get()?.data ??
    null
  );
}

export function readThumb(db: Database, id: string): Buffer | null {
  return (
    db.select({ thumb: fileData.thumb }).from(fileData).where(eq(fileData.fileId, id)).get()
      ?.thumb ?? null
  );
}

/** Someone's files, newest first: their own and the ones on notes about them. */
export function filesForPerson(db: Database, personId: string): FileInfo[] {
  return db
    .select(INFO)
    .from(files)
    .leftJoin(notes, eq(notes.id, files.noteId))
    .where(
      and(
        isNull(files.deletedAt),
        or(
          eq(files.personId, personId),
          and(eq(notes.personId, personId), isNull(notes.deletedAt)),
        ),
      ),
    )
    .orderBy(desc(files.createdAt))
    .all();
}

/** The files on each of these notes, oldest first. */
export function filesForNotes(db: Database, noteIds: string[]): Map<string, FileInfo[]> {
  const out = new Map<string, FileInfo[]>();
  if (noteIds.length === 0) return out;
  const rows = db
    .select(INFO)
    .from(files)
    .where(and(isNull(files.deletedAt), inArray(files.noteId, noteIds)))
    .orderBy(files.createdAt)
    .all();
  for (const f of rows) out.set(f.noteId!, [...(out.get(f.noteId!) ?? []), f]);
  return out;
}

/** Everything stored, the trash included, since it takes up room too. */
export function fileTotals(db: Database): { count: number; bytes: number } {
  return db
    .select({ count: sql<number>`count(*)`, bytes: sql<number>`coalesce(sum(${files.size}), 0)` })
    .from(files)
    .get()!;
}
