import { registerClient } from '@/server/platform/oauth';
import { oauthPost } from '@/server/platform/oauth-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** An app introduces itself before asking to connect (docs/claude.md). */
export const POST = (req: Request) => oauthPost(req, 201, (_db, body) => registerClient(body));
