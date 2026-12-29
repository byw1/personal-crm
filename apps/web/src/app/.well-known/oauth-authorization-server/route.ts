import { getDb } from '@crm/db';
import { originOf } from '@/server/platform/http';
import { serverMetadata } from '@/server/platform/oauth';
import { internetBlocked, notHere } from '@/server/platform/web-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  if (internetBlocked(getDb(), req.headers)) return notHere();
  return Response.json(serverMetadata(originOf(req)));
}
