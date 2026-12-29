import { formatBytes, MAX_FILE_BYTES, MAX_THUMB_BYTES } from '@crm/core/shared';
import { db } from '@/server/db';
import { addFile } from '@/server/model/files';
import { InputError } from '@/server/model/mutations';
import { sameOrigin } from '@/server/same-origin';
import { currentUser } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status: number) => Response.json({ error }, { status });

/** Room for the form around the file and its small picture. */
const MAX_BODY = MAX_FILE_BYTES + MAX_THUMB_BYTES + 64 * 1024;

/**
 * Attach one file: a form with `file`, `personId` or `noteId`, and for photos
 * a small `thumb` the browser made.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req.headers)) return fail('Not allowed.', 403);
  if (!(await currentUser())) return fail('Sign in first.', 401);
  const tooBig = `Files can be up to ${formatBytes(MAX_FILE_BYTES)}.`;
  // Before reading anything into memory.
  const length = Number(req.headers.get('content-length'));
  if (!length) return fail('That upload has no size.', 411);
  if (length > MAX_BODY) return fail(tooBig, 413);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail('That upload didn’t arrive in one piece. Try again.', 400);
  }
  const file = form.get('file');
  const thumb = form.get('thumb');
  if (!(file instanceof File)) return fail('Choose a file first.', 400);
  if (file.size > MAX_FILE_BYTES) return fail(tooBig, 413);
  try {
    const id = addFile(db(), {
      personId: String(form.get('personId') ?? '') || null,
      noteId: String(form.get('noteId') ?? '') || null,
      name: file.name,
      mime: file.type,
      data: Buffer.from(await file.arrayBuffer()),
      thumb: thumb instanceof File ? Buffer.from(await thumb.arrayBuffer()) : null,
    });
    return Response.json({ id });
  } catch (err) {
    if (err instanceof InputError) return fail(err.message, 400);
    throw err;
  }
}
