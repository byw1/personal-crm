import { currentUser } from '@/server/session';
import { subscribe } from '@/server/live';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Keep-alive comment, so proxies and phones don't drop a quiet stream. */
const PING_MS = 25_000;

/**
 * Live sync stream (Server-Sent Events). Sends `change` whenever content
 * changes anywhere; the shell refreshes the open screen when it hears one.
 */
export async function GET(req: Request) {
  if (!(await currentUser())) return new Response('Sign in first.', { status: 401 });
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(enc.encode(text));
        } catch {
          cleanup();
        }
      };
      send('retry: 3000\n: hello\n\n');
      const unsubscribe = subscribe((version) => send(`event: change\ndata: ${version}\n\n`));
      const ping = setInterval(() => send(': ping\n\n'), PING_MS);
      cleanup = () => {
        clearInterval(ping);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      req.signal.addEventListener('abort', () => cleanup(), { once: true });
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
    },
  });
}
