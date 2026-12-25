'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  createApiKeyAction,
  createWebhookAction,
  deleteWebhookAction,
  revealWebhookSecretAction,
  renewApiKeyAction,
  revokeApiKeyAction,
  setWebhookEnabledAction,
  testWebhookAction,
} from '@/server/platform-actions';
import {
  Section,
  buttonClass,
  chipClass,
  inputClass,
  linkButtonClass,
  quietButtonClass,
} from './ui';
import { ago } from './settings-ui';

export interface KeyView {
  id: string;
  name: string;
  prefix: string;
  scope: 'read' | 'write';
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export interface HookView {
  id: string;
  url: string;
  description: string | null;
  eventTypes: string[];
  enabled: boolean;
  createdBy: string;
  failures: number;
  deliveries: {
    id: string;
    eventType: string;
    status: string;
    responseCode: number | null;
    error: string | null;
    createdAt: string;
  }[];
}

/**
 * Copy to the clipboard. Its own copy rather than settings-forms' CopyButton:
 * a client module that both server pages and this client component import
 * sometimes went missing from the React client manifest in CI builds.
 */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={linkButtonClass}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

const LIFETIMES: { days: number | null; label: string }[] = [
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '1 year' },
  { days: null, label: 'Never' },
];

/** "Expires in 12 days", and whether that's soon enough to say so in amber. */
function expiry(iso: string | null): { text: string; tone: 'none' | 'soon' | 'over' } {
  if (!iso) return { text: 'never expires', tone: 'none' };
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
  if (days <= 0) return { text: 'expired', tone: 'over' };
  return {
    text: `expires in ${days} day${days === 1 ? '' : 's'}`,
    tone: days <= 7 ? 'soon' : 'none',
  };
}

type Msg = { tone: 'good' | 'bad'; text: string } | null;

function Message({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p
      role="status"
      className={`text-sm ${msg.tone === 'good' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}
    >
      {msg.text}
    </p>
  );
}

function Code({ text, label }: { text: string; label: string }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-neutral-500">{label}</span>
        <CopyButton text={text} />
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-neutral-100 p-3 font-mono text-xs text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
        {text}
      </pre>
    </div>
  );
}

const PLACEHOLDER = 'YOUR_API_KEY';

/** Settings → Integrations: keys, Claude, the extension, Zapier/n8n and webhooks. */
export function Integrations({
  origin,
  keys,
  hooks,
  eventTypes,
  privatePeople,
}: {
  origin: string;
  keys: KeyView[];
  privatePeople: { id: string; name: string }[];
  hooks: HookView[];
  eventTypes: { type: string; label: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'read' | 'write'>('write');
  const [days, setDays] = useState<number | null>(90);
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(null);
  const [keyMsg, setKeyMsg] = useState<Msg>(null);
  const key = fresh?.key ?? PLACEHOLDER;
  const mcpUrl = `${origin}/api/mcp`;

  const makeKey = (preset?: string) =>
    start(async () => {
      setKeyMsg(null);
      const res = await createApiKeyAction(preset ?? name, scope, days);
      if (!res.ok) return setKeyMsg({ tone: 'bad', text: res.error });
      setFresh({ name: preset ?? name, key: res.value.key });
      setName('');
      router.refresh();
    });

  return (
    <div className="space-y-6">
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Connect Claude, the browser extension, Zapier, n8n or your own scripts. Each one uses an API
        key; make one per app so you can turn one off without touching the others.
      </p>

      <Section title="API keys" id="keys">
        <div className="space-y-4">
          {fresh ? (
            <div className="space-y-2 rounded-lg border border-accent-500/40 bg-accent-500/5 p-3">
              <p className="text-sm font-medium">
                Your new key for “{fresh.name}”. Copy it now: it won’t be shown again.
              </p>
              <div className="flex items-center gap-2">
                <code
                  data-testid="new-api-key"
                  className="min-w-0 flex-1 break-all rounded bg-white px-2 py-1 font-mono text-xs dark:bg-neutral-900"
                >
                  {fresh.key}
                </code>
                <CopyButton text={fresh.key} />
              </div>
              <p className="text-xs text-neutral-500">
                The setup steps below now have it filled in.
              </p>
            </div>
          ) : null}

          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              makeKey();
            }}
          >
            <div className="min-w-48 flex-1">
              <label htmlFor="key-name" className="text-sm font-medium">
                New key for
              </label>
              <input
                id="key-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Claude, Zapier, browser extension…"
                className={`${inputClass} mt-1`}
                maxLength={80}
              />
            </div>
            <div role="radiogroup" aria-label="Access" className="flex gap-1.5 pb-1">
              {(['write', 'read'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={scope === s}
                  onClick={() => setScope(s)}
                  className={chipClass(scope === s)}
                >
                  {s === 'write' ? 'Read and change' : 'Read only'}
                </button>
              ))}
            </div>
            <div className="flex basis-full flex-wrap items-center gap-1.5">
              <span id="key-lifetime" className="mr-1 text-sm text-neutral-500">
                Stops working after
              </span>
              <div
                role="radiogroup"
                aria-labelledby="key-lifetime"
                className="flex flex-wrap gap-1.5"
              >
                {LIFETIMES.map((l) => (
                  <button
                    key={l.label}
                    type="button"
                    role="radio"
                    aria-checked={days === l.days}
                    onClick={() => setDays(l.days)}
                    className={chipClass(days === l.days)}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>
            <button className={buttonClass} disabled={pending || !name.trim()}>
              Make key
            </button>
          </form>
          <Message msg={keyMsg} />

          {keys.length ? (
            <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {keys.map((k) => (
                <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  <span className="font-medium">{k.name}</span>
                  <span className="font-mono text-xs text-neutral-500">crm_{k.prefix}_…</span>
                  <span className="text-xs text-neutral-500">
                    {k.scope === 'write' ? 'Read and change' : 'Read only'} ·{' '}
                    {k.lastUsedAt ? `used ${ago(k.lastUsedAt)}` : 'never used'} ·{' '}
                    <span
                      className={
                        expiry(k.expiresAt).tone === 'over'
                          ? 'font-medium text-red-700 dark:text-red-400'
                          : expiry(k.expiresAt).tone === 'soon'
                            ? 'font-medium text-amber-700 dark:text-amber-400'
                            : ''
                      }
                    >
                      {expiry(k.expiresAt).text}
                    </span>
                  </span>
                  {k.expiresAt ? (
                    <button
                      type="button"
                      className={`${linkButtonClass} ml-auto`}
                      disabled={pending}
                      title="Start its time again. The key stays the same."
                      onClick={() =>
                        start(async () => {
                          const res = await renewApiKeyAction(k.id);
                          setKeyMsg(
                            res.ok
                              ? { tone: 'good', text: `Renewed “${k.name}”.` }
                              : { tone: 'bad', text: res.error },
                          );
                          router.refresh();
                        })
                      }
                    >
                      Renew
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={`${linkButtonClass} ${k.expiresAt ? '' : 'ml-auto'}`}
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        await revokeApiKeyAction(k.id);
                        router.refresh();
                      })
                    }
                  >
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-neutral-500">No keys yet.</p>
          )}
          <p className="text-xs text-neutral-500">
            You get a reminder a week before a key expires. See where each one was used in the{' '}
            <a className="underline" href="/settings/sign-in/activity?show=keys">
              security log
            </a>
            .
          </p>
        </div>
      </Section>

      <Section title="Private people" id="private">
        <div className="space-y-3 text-sm text-neutral-600 dark:text-neutral-400">
          <p>
            Choose “Make private” on someone’s page to hide them from every key: the API, Claude,
            the browser extension, webhooks, your iOS Shortcut and Comms. Touches, notes and
            reminders that involve them are hidden too. Their name typed as plain text in someone
            else’s notes isn’t caught, so mention them with @ instead.
          </p>
          {privatePeople.length ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Private people">
              {privatePeople.map((p) => (
                <li key={p.id}>
                  <a
                    href={`/people/${p.id}`}
                    className="font-medium text-neutral-900 hover:underline dark:text-neutral-100"
                  >
                    {p.name}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nobody is private yet.</p>
          )}
        </div>
      </Section>

      <Section title="Claude (MCP)" id="claude">
        <div className="space-y-4 text-sm text-neutral-600 dark:text-neutral-400">
          <p>
            Let Claude look people up, see who’s due, log calls and add notes for you: “who should I
            catch up with this week?”, “log that I had coffee with Sam, we talked about his move”.
            {fresh ? null : ' Make a key above first and it’s filled in here.'}
          </p>
          <Code
            label="Claude Code: run this in a terminal"
            text={`claude mcp add --transport http crm ${mcpUrl} --header "Authorization: Bearer ${key}"`}
          />
          <Code
            label="Claude Desktop: Settings → Developer → Edit Config, add inside “mcpServers”"
            text={JSON.stringify(
              {
                crm: {
                  command: 'npx',
                  args: ['-y', 'mcp-remote', mcpUrl, '--header', `Authorization: Bearer ${key}`],
                },
              },
              null,
              2,
            )}
          />
          <p className="text-xs">
            Claude Desktop needs Node.js for <span className="font-mono">npx</span>. The server
            address must be reachable from that computer: use the Tailscale address from the Access
            tab to use it away from home. Any other MCP client works with{' '}
            <span className="font-mono">{mcpUrl}</span> and the same header.
          </p>
        </div>
      </Section>

      <Section title="Browser extension" id="extension">
        <div className="space-y-3 text-sm text-neutral-600 dark:text-neutral-400">
          <p>
            On a LinkedIn profile, a company page or any site, see if you already know them, add
            them in one click, or log that you messaged them. Works in Chrome, Arc, Brave and Edge.
          </p>
          <a href="/api/extension" className={`${quietButtonClass} inline-flex`} download>
            Download the extension (.zip)
          </a>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Unzip it, then open chrome://extensions and turn on Developer mode (top right).</li>
            <li>Click “Load unpacked” and choose the unzipped folder.</li>
            <li>
              Click the extension’s icon, paste this address and a key (make one above called
              “Browser extension”):
              <span className="mt-1 flex items-center gap-2">
                <span className="font-mono text-neutral-900 dark:text-neutral-100">{origin}</span>
                <CopyButton text={origin} />
              </span>
            </li>
          </ol>
        </div>
      </Section>

      <Section title="Zapier, n8n and Make" id="automation">
        <div className="space-y-3 text-sm text-neutral-600 dark:text-neutral-400">
          <p>
            Two ways in: send events out with a webhook (below), or call the API to read and change
            things. Every call sends the key as{' '}
            <span className="font-mono">Authorization: Bearer …</span>.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <span className="font-medium text-neutral-900 dark:text-neutral-100">n8n:</span> use
              an HTTP Request node with “Header Auth” (name Authorization, value Bearer + your key),
              or import the API description from the link below. A Webhook node plus a webhook here
              gives you a trigger.
            </li>
            <li>
              <span className="font-medium text-neutral-900 dark:text-neutral-100">Zapier:</span>{' '}
              “Webhooks by Zapier → Catch Hook” as the trigger, then paste its URL as a webhook
              below. To add people or log touches from a Zap, use “Webhooks by Zapier → POST” to{' '}
              <span className="font-mono">{origin}/api/v1/people</span>.
            </li>
            <li>
              Your CRM must be reachable from the internet for Zapier and Make (n8n on the same Mac
              or tailnet works as is).
            </li>
          </ul>
          <Code
            label="Try it: add someone"
            text={`curl -X POST ${origin}/api/v1/people \\\n  -H "Authorization: Bearer ${key}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"name":"Sam Rivera","email":"sam@example.com","company":"Acme","tags":["investor"]}'`}
          />
          <p>
            Full reference:{' '}
            <a className="underline" href="/api/v1/openapi.json" target="_blank" rel="noreferrer">
              API description (OpenAPI)
            </a>{' '}
            ·{' '}
            <a className="underline" href="/help#api">
              API guide
            </a>
          </p>
        </div>
      </Section>

      <Webhooks hooks={hooks} eventTypes={eventTypes} />
    </div>
  );
}

function Webhooks({
  hooks,
  eventTypes,
}: {
  hooks: HookView[];
  eventTypes: { type: string; label: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [url, setUrl] = useState('');
  const [types, setTypes] = useState<string[]>([]);
  const [msg, setMsg] = useState<Msg>(null);
  const [secret, setSecret] = useState<{ id: string; secret: string } | null>(null);

  const toggle = (t: string) =>
    setTypes((list) => (list.includes(t) ? list.filter((x) => x !== t) : [...list, t]));

  return (
    <Section title="Webhooks" id="webhooks">
      <div className="space-y-4">
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Send a JSON message to an address whenever something happens. Each one is signed with a{' '}
          <span className="font-mono">CRM-Signature</span> header so the receiver can check it.
        </p>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              setMsg(null);
              const res = await createWebhookAction({ url, eventTypes: types });
              if (!res.ok) return setMsg({ tone: 'bad', text: res.error });
              setSecret({ id: res.value.id, secret: res.value.secret });
              setUrl('');
              setTypes([]);
              setMsg({ tone: 'good', text: 'Added. Send a test to check it.' });
              router.refresh();
            });
          }}
        >
          <div>
            <label htmlFor="hook-url" className="text-sm font-medium">
              Send to
            </label>
            <input
              id="hook-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://hooks.zapier.com/hooks/catch/…"
              className={`${inputClass} mt-1 font-mono`}
            />
          </div>
          <fieldset>
            <legend className="text-sm font-medium">When</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={types.length === 0}
                className={chipClass(types.length === 0)}
                onClick={() => setTypes([])}
              >
                Anything happens
              </button>
              {eventTypes.map((e) => (
                <button
                  key={e.type}
                  type="button"
                  aria-pressed={types.includes(e.type)}
                  className={chipClass(types.includes(e.type))}
                  onClick={() => toggle(e.type)}
                >
                  {e.label}
                </button>
              ))}
            </div>
          </fieldset>
          <button className={buttonClass} disabled={pending || !url.trim()}>
            Add webhook
          </button>
          <Message msg={msg} />
        </form>

        {hooks.length ? (
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {hooks.map((h) => (
              <li key={h.id} className="space-y-2 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 break-all font-mono text-xs">{h.url}</span>
                  {!h.enabled ? (
                    <span className="rounded bg-neutral-200 px-1.5 text-xs dark:bg-neutral-800">
                      off
                    </span>
                  ) : null}
                </div>
                <div className="text-xs text-neutral-500">
                  {h.eventTypes.length
                    ? h.eventTypes
                        .map((t) => eventTypes.find((e) => e.type === t)?.label ?? t)
                        .join(', ')
                    : 'Everything'}
                  {h.createdBy !== 'manual' ? ' · added through the API' : ''}
                  {h.failures ? ` · ${h.failures} failed in a row` : ''}
                </div>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    className={linkButtonClass}
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        await testWebhookAction(h.id);
                        router.refresh();
                      })
                    }
                  >
                    Send test
                  </button>
                  <button
                    type="button"
                    className={linkButtonClass}
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await revealWebhookSecretAction(h.id);
                        if (res.ok) setSecret({ id: h.id, secret: res.value });
                      })
                    }
                  >
                    Signing secret
                  </button>
                  <button
                    type="button"
                    className={linkButtonClass}
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        await setWebhookEnabledAction(h.id, !h.enabled);
                        router.refresh();
                      })
                    }
                  >
                    {h.enabled ? 'Turn off' : 'Turn on'}
                  </button>
                  <button
                    type="button"
                    className={linkButtonClass}
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        await deleteWebhookAction(h.id);
                        router.refresh();
                      })
                    }
                  >
                    Delete
                  </button>
                </div>
                {secret?.id === h.id ? (
                  <div className="flex items-center gap-2 text-xs">
                    <code className="break-all font-mono">{secret.secret}</code>
                    <CopyButton text={secret.secret} />
                  </div>
                ) : null}
                {h.deliveries.length ? (
                  <ul className="space-y-0.5 text-xs text-neutral-500" aria-label="Recent sends">
                    {h.deliveries.map((d) => (
                      <li key={d.id}>
                        <span
                          className={
                            d.status === 'ok'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : d.status === 'failed'
                                ? 'text-red-700 dark:text-red-400'
                                : ''
                          }
                        >
                          {d.status === 'ok'
                            ? 'Sent'
                            : d.status === 'failed'
                              ? 'Failed'
                              : 'Retrying'}
                        </span>{' '}
                        {d.eventType} · {ago(d.createdAt)}
                        {d.error ? ` · ${d.error}` : ''}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Section>
  );
}
