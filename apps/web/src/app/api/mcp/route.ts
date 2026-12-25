import { getDb } from '@crm/db';
import { authenticate } from '@/server/platform/http';
import { handleMcpBody } from '@/server/platform/mcp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The MCP server for Claude and other assistants (docs/api.md#mcp).
 * Streamable HTTP without sessions or a server-to-client stream: every
 * POST gets its answer as JSON. Takes the same API keys
 * as `/api/v1`, and the tokens of apps connected with one click.
 */
export async function POST(req: Request) {
  const auth = authenticate(req, { mcp: true });
  if (!auth.ok) return auth.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
      { status: 400 },
    );
  }
  return handleMcpBody(getDb(), auth.key.scope, body);
}

/** No server-initiated stream; clients fall back to plain POSTs. */
export function GET() {
  return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
}

export function DELETE() {
  return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
}
