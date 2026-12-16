import { getDb } from '@crm/db';
import { apiError, handleApi } from '@/server/platform/api';
import { authenticate, originOf, readJson } from '@/server/platform/http';
import { openApiSpec } from '@/server/platform/openapi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The public REST API (docs/api.md). Needs an API key from Settings →
 * Integrations; no cookies, so it isn't open to cross-site requests.
 * `GET /api/v1/openapi.json` is open, so tools can read the description.
 */
type Ctx = { params: Promise<{ path?: string[] }> };

async function handle(req: Request, { params }: Ctx): Promise<Response> {
  const path = ((await params).path ?? []).map((p) => decodeURIComponent(p));
  if (req.method === 'GET' && path.join('/') === 'openapi.json') {
    return Response.json(openApiSpec(originOf(req)));
  }
  const auth = authenticate(req);
  if (!auth.ok) return auth.response;
  let body: Record<string, unknown> = {};
  if (req.method !== 'GET' && req.method !== 'DELETE') {
    const read = await readJson(req);
    if (!read) return apiError(400, 'The body must be a JSON object.');
    body = read;
  }
  return handleApi(getDb(), {
    method: req.method,
    path,
    query: new URL(req.url).searchParams,
    body,
    origin: originOf(req),
    key: auth.key,
  });
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
export const DELETE = handle;
