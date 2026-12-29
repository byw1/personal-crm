import { getDb, type Database } from '@crm/db';
import { OAuthError } from './oauth';
import { readJson } from './http';
import { internetBlocked, notHere } from './web-access';

const MAX_BODY = 20_000;

/** Run an OAuth endpoint: internet gate, small bodies only, errors in OAuth's shape. */
export async function oauthPost(
  req: Request,
  status: number,
  fn: (db: Database, body: Record<string, unknown>) => object,
): Promise<Response> {
  const db = getDb();
  if (internetBlocked(db, req.headers)) return notHere();
  const headers = { 'cache-control': 'no-store', pragma: 'no-cache' };
  const fail = (error: string, error_description: string, code = 400) =>
    Response.json({ error, error_description }, { status: code, headers });
  if (Number(req.headers.get('content-length') ?? MAX_BODY + 1) > MAX_BODY) {
    return fail('invalid_request', 'That request is too big.', 413);
  }
  const body = await readJson(req);
  if (!body) return fail('invalid_request', 'Couldn’t read that.');
  try {
    return Response.json(fn(db, body), { status, headers });
  } catch (err) {
    if (err instanceof OAuthError) return fail(err.code, err.message);
    throw err;
  }
}
