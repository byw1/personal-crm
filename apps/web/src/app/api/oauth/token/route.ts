import { exchangeToken } from '@/server/platform/oauth';
import { oauthPost } from '@/server/platform/oauth-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Swap an approval code, or a refresh token, for a new access token. */
export const POST = (req: Request) => oauthPost(req, 200, exchangeToken);
