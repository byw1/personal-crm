'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { BRAND } from '@crm/brand';
import type { ClaudeReach } from '@/lib/claude-reach';
import { expiry } from '@/lib/key-expiry';
import { deleteOldAiKeyAction, setWebAccessAction } from '@/server/claude-actions';
import { renewApiKeyAction, revokeApiKeyAction } from '@/server/platform-actions';
import { ago } from './settings-ui';
import { Section, Spinner, accentButtonClass, linkButtonClass, quietButtonClass } from './ui';

function Copyable({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-neutral-500">{label}</span>
        <button
          type="button"
          className={linkButtonClass}
          aria-label={`Copy: ${label}`}
          onClick={() =>
            void navigator.clipboard?.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-neutral-100 p-3 font-mono text-xs text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
        {text}
      </pre>
    </div>
  );
}

const body = 'space-y-4 text-sm text-neutral-600 dark:text-neutral-400';
const connectorName = encodeURIComponent(BRAND.name);

/** Settings → Claude. */
export function ClaudeSettings({
  origin,
  secureOrigin,
  reach,
  connections,
  web,
  oldKey,
  prompts,
}: {
  origin: string;
  /** The private https address, when Tailscale gives one. */
  secureOrigin: string | null;
  reach: ClaudeReach;
  connections: {
    id: string;
    name: string;
    scope: string;
    lastUsedAt: string | null;
    expiresAt: string | null;
  }[];
  web: { on: boolean; funnel: boolean; tailscale: boolean; url: string | null };
  oldKey: boolean;
  prompts: { title: string; description: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Claude Code only signs in over https or on this computer.
  const signInWorks = (o: string) =>
    o.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(o);
  const codeOrigin = signInWorks(origin) ? origin : secureOrigin;
  const webUrl = `${web.url}/api/mcp`;

  const setWeb = (on: boolean) =>
    start(async () => {
      const res = await setWebAccessAction(on);
      setError(res?.error ?? null);
      router.refresh();
    });

  return (
    <div className="space-y-6">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Use your own Claude with your CRM: ask who to catch up with, have it plan your week, draft
        texts and tidy up. It works through the CRM’s tools, so there’s no API key to buy. Nothing
        is sent to anyone unless you tap Send here.
      </p>

      {oldKey ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <span className="min-w-0 flex-1">
            You have an Anthropic API key saved from before. Nothing uses it any more, so it’s safe
            to delete.
          </span>
          <button
            type="button"
            className={quietButtonClass}
            disabled={pending}
            onClick={() => start(async () => void (await deleteOldAiKeyAction(), router.refresh()))}
          >
            Delete it
          </button>
        </div>
      ) : null}

      <Section title="Connected" id="connected">
        {connections.length ? (
          <ul className="divide-y divide-neutral-100 text-sm dark:divide-neutral-800">
            {connections.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="font-medium">{c.name}</span>
                <span className="text-xs text-neutral-500">
                  {c.scope === 'write' ? 'Read and change' : 'Read only'} ·{' '}
                  {c.lastUsedAt ? `used ${ago(c.lastUsedAt)}` : 'never used'}
                  {expiry(c.expiresAt).tone === 'none' ? '' : ` · ${expiry(c.expiresAt).text}`}
                </span>
                {expiry(c.expiresAt).tone === 'none' ? null : (
                  <button
                    type="button"
                    className={linkButtonClass}
                    disabled={pending}
                    aria-label={`Renew ${c.name}`}
                    onClick={() =>
                      start(async () => void (await renewApiKeyAction(c.id), router.refresh()))
                    }
                  >
                    Renew
                  </button>
                )}
                <button
                  type="button"
                  className={`${linkButtonClass} ml-auto`}
                  disabled={pending}
                  aria-label={`Disconnect ${c.name}`}
                  onClick={() =>
                    start(async () => void (await revokeApiKeyAction(c.id), router.refresh()))
                  }
                >
                  Disconnect
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-500">Nothing yet. Pick one below.</p>
        )}
      </Section>

      <Section title="Claude on your computer" id="desktop">
        <div className={body}>
          <form method="post" action="/api/connect/desktop" className="space-y-3">
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2">
                <input type="radio" name="scope" value="write" defaultChecked /> Read and change
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="scope" value="read" /> Read only
              </label>
            </div>
            <button className={accentButtonClass}>Download for Claude Desktop</button>
          </form>
          <p>
            Double-click the file and press Install. If nothing opens, drag it onto Claude Desktop’s
            Settings → Extensions. Install it within 30 minutes; after that, download it again.
          </p>
          {/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin) ? (
            <p className="text-xs text-neutral-500">
              This download is for the computer you’re on now. For another one, open this page
              there.
            </p>
          ) : null}
        </div>
      </Section>

      <Section title="Claude Code" id="code">
        <div className={body}>
          {codeOrigin ? (
            <>
              <Copyable
                label="Run this in a terminal"
                text={`claude mcp add --transport http crm ${codeOrigin}/api/mcp`}
              />
              <p>
                Then type <span className="font-mono">/mcp</span> in Claude Code, pick{' '}
                <span className="font-mono">crm</span> and sign in. Your browser opens and asks you
                to allow it.
              </p>
            </>
          ) : (
            <p>
              Signing in from Claude Code needs a secure address. Turn on Tailscale in{' '}
              <Link href="/settings" className="underline">
                Settings → Access
              </Link>
              , or use a key from{' '}
              <Link href="/settings/integrations#mcp" className="underline">
                Settings → Integrations
              </Link>
              .
            </p>
          )}
        </div>
      </Section>

      <Section title="Claude on the web and your phone" id="web">
        <div className={body}>
          {web.on ? (
            <>
              <p role="status">
                <strong className="text-neutral-900 dark:text-neutral-100">On.</strong>{' '}
                {web.funnel
                  ? 'Claude can reach your CRM from the internet.'
                  : 'But Tailscale isn’t sharing the address right now, so Claude can’t reach it. Turn it off and on again.'}
              </p>
              <ol className="list-decimal space-y-1 pl-5">
                <li>
                  <a
                    className="underline"
                    target="_blank"
                    rel="noreferrer"
                    href={`https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${connectorName}&connectorUrl=${encodeURIComponent(webUrl)}`}
                  >
                    Add it to Claude
                  </a>{' '}
                  (the name and address are filled in), then press Connect.
                </li>
                <li>
                  Allow it on the page that opens. That page only opens on a device signed in to
                  your Tailscale network.
                </li>
                <li>It then works in Claude on the web, your phone and your computer.</li>
              </ol>
              <Copyable label="The address, if you need it" text={webUrl} />
              <button
                type="button"
                className={quietButtonClass}
                disabled={pending}
                onClick={() => setWeb(false)}
              >
                {pending ? <Spinner /> : null} Turn off
              </button>
            </>
          ) : (
            <>
              <p>
                Off. Claude on the web and phone connects from Anthropic’s servers, so your CRM
                needs an address on the internet. Turning this on makes one with Tailscale Funnel.
              </p>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  From the internet, only Claude’s connection answers. Every page, sign-in and other
                  part of the CRM stays private.
                </li>
                <li>
                  Only a Claude you allowed can read anything, and you can disconnect it here.
                </li>
                <li>
                  Your Tailscale address becomes publicly known, so strangers can find that
                  something is there.
                </li>
              </ul>
              {web.tailscale ? (
                <button
                  type="button"
                  className={quietButtonClass}
                  disabled={pending}
                  onClick={() => setWeb(true)}
                >
                  {pending ? <Spinner /> : null} Turn on
                </button>
              ) : (
                <p>
                  Set up Tailscale in{' '}
                  <Link href="/settings" className="underline">
                    Settings → Access
                  </Link>{' '}
                  first.
                </p>
              )}
            </>
          )}
          {error ? (
            <p role="alert" className="whitespace-pre-line text-red-600 dark:text-red-400">
              {error}
            </p>
          ) : null}
        </div>
      </Section>

      <Section title="What to ask" id="prompts">
        <div className={body}>
          <p>
            Ask in your own words, or pick a ready-made one: type{' '}
            <span className="font-mono">/</span> in Claude Code, or press + in the Claude app.
            {reach ? ' “✨” buttons around the CRM open Claude with one filled in.' : ''}
          </p>
          <dl className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {prompts.map((p) => (
              <div key={p.title} className="py-2">
                <dt className="font-medium text-neutral-900 dark:text-neutral-100">{p.title}</dt>
                <dd>{p.description}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Section>
    </div>
  );
}
