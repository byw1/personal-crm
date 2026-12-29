import { opensInBrowser } from '@crm/core/shared';
import { db } from '@/server/db';
import { getFile, readFile, readThumb } from '@/server/model/files';
import { currentUser } from '@/server/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const gone = () => new Response('That file is gone.', { status: 404 });

/** `filename*` for every name, with a plain fallback for old software. */
function disposition(kind: 'inline' | 'attachment', name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const full = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${plain}"; filename*=UTF-8''${full}`;
}

/**
 * Open a file (`?thumb=1` for its small picture, `?download=1` to save it).
 * Only pictures and PDFs open in the browser; anything else downloads, so a
 * file can't act as a page on the app's own address.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return new Response('Sign in first.', { status: 401 });
  const { id } = await params;
  const q = new URL(req.url).searchParams;
  const f = getFile(db(), id);
  if (!f || f.deletedAt) return gone();
  // A file never changes after it's added. Kept only by this browser, and
  // briefly, so a removed file or a sign-out takes effect.
  const cache = { 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' };
  if (q.has('thumb')) {
    const thumb = readThumb(db(), id);
    if (!thumb) return gone();
    return new Response(new Uint8Array(thumb), {
      headers: { ...cache, 'content-type': 'image/jpeg' },
    });
  }
  const data = readFile(db(), id);
  if (!data) return gone();
  const inline = opensInBrowser(f.mime) && !q.has('download');
  return new Response(new Uint8Array(data), {
    headers: {
      ...cache,
      'content-type': f.mime,
      'content-length': String(data.length),
      'content-disposition': disposition(inline ? 'inline' : 'attachment', f.name),
    },
  });
}
