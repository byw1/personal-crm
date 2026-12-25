import { headers } from 'next/headers';
import { Section } from '@/components/ui';
import { CopyButton, TailscaleButton } from '@/components/settings-forms';
import { Dot } from '@/components/settings-ui';
import { accessUrls } from '@/server/ops/access';
import { runMode } from '@/server/ops/runtime';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Access' };
export const dynamic = 'force-dynamic';

/** How to reach the CRM from a phone or laptop, with QR codes to scan. */
export default async function AccessPage() {
  await requireUser();
  const { urls, tailscale } = await accessUrls();
  const host = (await headers()).get('host');
  const mode = runMode();
  return (
    <div className="space-y-6">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Scan a code with your phone’s camera to open the CRM there, then use Share → Add to Home
        Screen. You’re on <span className="font-mono">{host}</span> now.
      </p>

      <Section title="Tailscale (recommended)">
        {tailscale.serving && tailscale.url ? (
          <p className="flex items-center gap-2 text-sm">
            <Dot tone="good" /> On. <span className="font-mono">{tailscale.url}</span> works with
            https on every device signed in to your tailnet, at home or away. Nothing is open to the
            internet.
          </p>
        ) : tailscale.running ? (
          <div className="space-y-3 text-sm">
            <p>
              Tailscale is connected as <span className="font-mono">{tailscale.dnsName}</span>.
              Serve the CRM there to get a private https address that works away from home.
            </p>
            <TailscaleButton />
          </div>
        ) : (
          <div className="space-y-2 text-sm text-neutral-600 dark:text-neutral-400">
            <p>
              {tailscale.installed
                ? `Tailscale is installed but not connected${tailscale.error ? ` (${tailscale.error})` : ''}. Open it and sign in, then come back here.`
                : 'Tailscale gives the CRM a private https address that works from your phone anywhere, without opening anything to the internet.'}
            </p>
            {!tailscale.installed ? (
              <p>
                Install it on this Mac and on your phone from{' '}
                <a
                  className="underline"
                  href="https://tailscale.com/download"
                  target="_blank"
                  rel="noreferrer"
                >
                  tailscale.com/download
                </a>
                , sign in with the same account on both, then reload this page.
              </p>
            ) : null}
          </div>
        )}
      </Section>

      <Section title="Addresses">
        <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {urls.map((u) => (
            <li key={u.url} className="flex gap-4 py-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-xs font-medium uppercase tracking-wide text-neutral-500">
                  {u.label}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Dot tone={u.works === false ? 'warn' : u.works ? 'good' : 'off'} />
                  <a href={u.url} className="break-all font-mono text-sm hover:underline">
                    {u.url}
                  </a>
                  <CopyButton text={u.url} />
                </div>
                <p className="text-xs text-neutral-500">{u.note}</p>
              </div>
              {u.qr ? (
                <div
                  className="h-28 w-28 shrink-0 rounded-md bg-white p-1"
                  aria-label={`QR code for ${u.url}`}
                  role="img"
                  // Generated server-side by the qrcode library from the URL above.
                  dangerouslySetInnerHTML={{ __html: u.qr }}
                />
              ) : null}
            </li>
          ))}
        </ul>
        {mode !== 'mac' && mode !== 'app' ? (
          <p className="mt-3 text-xs text-neutral-500">
            The <span className="font-mono">crm.local</span> name is announced by the Mac app. Run
            the CRM with it to get one.
          </p>
        ) : null}
      </Section>
    </div>
  );
}
