import { BRAND } from '@crm/brand';
import { db } from '@/server/db';
import { InputError } from '@/server/model/mutations';
import { currentUser } from '@/server/session';
import { logSecurity } from '@/server/model/security-log';
import { clientKey } from '@/server/rate-limit';
import { exportCsv, exportJson, exportVCards, exportZip } from '@/server/model/export';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One-click export: `?format=json` (everything but files), `zip`
 * (everything, files too), `csv` (a row per person) or
 * `vcard` (for Apple or Google Contacts). `&ids=per_a,per_b` limits CSV and
 * vCard to those people (bulk "Export selected").
 */
export async function GET(req: Request) {
  if (!(await currentUser())) return new Response('Sign in first.', { status: 401 });
  const url = new URL(req.url);
  const format = url.searchParams.get('format') ?? 'json';
  const ids = url.searchParams.get('ids')?.split(',').filter(Boolean);
  const stamp = new Date().toISOString().slice(0, 10);
  const base = `${BRAND.slug}-${stamp}`;
  const send = (body: BodyInit, type: string, ext: string) => {
    logSecurity(db(), {
      kind: 'exported',
      detail:
        ext === 'json'
          ? 'Everything, as JSON'
          : ext === 'zip'
            ? 'Everything with files, as a zip'
            : `${ids ? `${ids.length} selected` : 'Everyone'}, as ${ext === 'vcf' ? 'vCard' : 'CSV'}`,
      address: clientKey(req.headers),
      userAgent: req.headers.get('user-agent'),
    });
    return new Response(body, {
      headers: {
        'content-type': type,
        'content-disposition': `attachment; filename="${base}.${ext}"`,
        'cache-control': 'no-store',
      },
    });
  };
  switch (format) {
    case 'json':
      return send(exportJson(db()), 'application/json; charset=utf-8', 'json');
    case 'zip': {
      let parts: ReturnType<typeof exportZip>;
      try {
        parts = exportZip(db());
      } catch (err) {
        if (err instanceof InputError) return new Response(err.message, { status: 413 });
        throw err;
      }
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            const next = parts.next();
            if (next.done) controller.close();
            else controller.enqueue(next.value);
          },
          cancel: () => void parts.return(undefined),
        },
        { highWaterMark: 0 },
      );
      return send(stream, 'application/zip', 'zip');
    }
    case 'csv':
      return send(exportCsv(db(), ids), 'text/csv; charset=utf-8', 'csv');
    case 'vcard':
    case 'vcf':
      return send(exportVCards(db(), ids), 'text/vcard; charset=utf-8', 'vcf');
    default:
      return new Response('Use format=json, zip, csv or vcard.', { status: 400 });
  }
}
