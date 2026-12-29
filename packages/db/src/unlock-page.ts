import { createServer, type IncomingMessage } from 'node:http';
import { BRAND } from '@crm/brand';
import { parseRecoveryKey, storeKey } from './database-key.js';
import { forgetKnownKey, keyOpens } from './driver.js';

/**
 * The page people see when the data was moved to a new machine: the database
 * is encrypted and its key isn't here yet. It takes the CRM's own port until
 * the recovery key is typed in, saves the key, and lets start-up carry on.
 *
 * It says nothing about the data. Guessing is hopeless (the key is 160 random
 * bits), so the page needs no sign-in.
 */
export async function askForKey(
  databasePath: string,
  opts: { port?: number; host?: string; log?: (line: string) => void } = {},
): Promise<void> {
  const port = opts.port ?? (Number(process.env.PORT) || 3100);
  const log = opts.log ?? ((line: string) => console.log(`[migrate] ${line}`));
  await new Promise<void>((resolve, reject) => {
    const server = createServer(async (req, res) => {
      const send = (status: number, type: string, body: string) =>
        res
          .writeHead(status, {
            'content-type': `${type}; charset=utf-8`,
            'cache-control': 'no-store',
            'content-security-policy':
              "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
            'referrer-policy': 'no-referrer',
            'x-content-type-options': 'nosniff',
            connection: 'close',
          })
          .end(body);
      try {
        const path = (req.url ?? '/').split('?')[0]!;
        if (path === '/api/health') {
          return void send(503, 'application/json', '{"status":"locked"}');
        }
        if (path.startsWith('/api/'))
          return void send(503, 'application/json', '{"error":"locked"}');
        if (req.method !== 'POST') return void send(200, 'text/html', page());
        const key = parseRecoveryKey(new URLSearchParams(await body(req)).get('key') ?? '');
        if (!key) {
          return void send(
            400,
            'text/html',
            page('A recovery key is eight groups of four letters and digits.'),
          );
        }
        if (!keyOpens(databasePath, key)) {
          return void send(403, 'text/html', page('That key doesn’t open this database.'));
        }
        const place = storeKey(databasePath, key);
        forgetKnownKey(databasePath);
        log(`unlocked; the key is saved on this machine (${place})`);
        send(200, 'text/html', done());
        clearInterval(orphan);
        server.close(() => resolve());
        server.closeIdleConnections();
      } catch (err) {
        log(`unlock page: ${(err as Error).message}`);
        send(500, 'text/html', page((err as Error).message));
      }
    });
    // Whoever started us (the Mac app, crmctl) has quit: don't keep its port.
    const parent = process.ppid;
    const orphan = setInterval(() => {
      if (process.ppid !== parent) process.exit(4);
    }, 2000);
    server.on('error', (err) => {
      clearInterval(orphan);
      reject(err);
    });
    server.listen(port, opts.host ?? process.env.BIND_HOST ?? '0.0.0.0', () =>
      log(`waiting for the recovery key at http://localhost:${port}`),
    );
  });
}

async function body(req: IncomingMessage): Promise<string> {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 2000) throw new Error('That’s too long to be a recovery key.');
  }
  return text;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const shell = (inner: string, head = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(BRAND.name)}</title>${head}
<style>
:root{color-scheme:light dark}
body{font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#fafafa;color:#171717}
main{max-width:26rem;padding:1.5rem}
h1{font-size:1.4rem;margin:0 0 .5rem}
label{display:block;font-weight:500;margin-top:1.25rem}
input{box-sizing:border-box;width:100%;margin-top:.35rem;padding:.65rem .75rem;font:16px ui-monospace,Menlo,monospace;border:1px solid #737373;border-radius:.5rem;background:#fff;color:inherit}
button{margin-top:1rem;padding:.65rem 1.1rem;font:inherit;font-weight:500;border:0;border-radius:.5rem;background:#171717;color:#fff}
.error{color:#b91c1c}
@media (prefers-color-scheme:dark){body{background:#0a0a0a;color:#f5f5f5}input{background:#171717}button{background:#f5f5f5;color:#171717}.error{color:#f87171}}
</style></head><body><main>${inner}</main></body></html>`;

const page = (error?: string) =>
  shell(`<h1>Enter your recovery key</h1>
<p>The data in this ${esc(BRAND.name)} is encrypted, and this machine doesn’t have its key yet. That’s normal after moving to a new computer.</p>
<form method="post" action="/">
<label for="key">Recovery key</label>
<input id="key" name="key" autocomplete="off" autocapitalize="characters" spellcheck="false" autofocus required placeholder="XXXX-XXXX-…"${error ? ' aria-describedby="error" aria-invalid="true"' : ''}>
${error ? `<p class="error" id="error" role="alert">${esc(error)}</p>` : ''}
<button>Unlock</button>
</form>`);

const done = () =>
  shell(
    `<h1>Unlocked</h1><p>${esc(BRAND.name)} is starting. This page opens it in a few seconds.</p>`,
    '<meta http-equiv="refresh" content="8;url=/">',
  );
