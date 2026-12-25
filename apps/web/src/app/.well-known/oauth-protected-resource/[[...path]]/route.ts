import { getDb } from '@crm/db';
import { originOf } from '@/server/platform/http';
import { resourceMetadata } from '@/server/platform/oauth';
import { internetBlocked, notHere } from '@/server/platform/web-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Tells an MCP app where to sign in. Apps look here, and at `…/api/mcp` under it. */
export async function GET(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = ((await params).path ?? []).join('/');
  if (internetBlocked(getDb(), req.headers) || (path && path !== 'api/mcp')) return notHere();
  return Response.json(resourceMetadata(originOf(req)));
}
