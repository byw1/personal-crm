import { timeAgo } from '@crm/core/shared';
import { Section } from '@/components/ui';
import { CopyButton } from '@/components/settings-forms';
import { Dot, Row, Rows } from '@/components/settings-ui';
import { CommsSecretForm } from '@/components/comms-settings';
import { db } from '@/server/db';
import { commsState } from '@/server/comms/settings';
import { commsCounts } from '@/server/comms/sync';
import { port, tailscaleInfo } from '@/server/ops/access';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Comms' };
export const dynamic = 'force-dynamic';

const HEARD_RECENTLY_MS = 2 * 24 * 3600_000;

/** Connect Comms (the shared iMessage inbox) so the two stay in step. */
export default async function CommsSettingsPage() {
  await requireUser();
  const d = db();
  const s = commsState(d);
  const counts = commsCounts(d);
  const local = `http://localhost:${port()}/api/comms`;
  const tailscale = await tailscaleInfo().catch(() => null);
  const remote = tailscale?.serving && tailscale.url ? `${tailscale.url}/api/comms` : null;

  const heard = s.lastSeenAt && Date.now() - s.lastSeenAt.getTime() < HEARD_RECENTLY_MS;
  const status = !s.hasSecret
    ? { tone: 'off' as const, text: 'Not connected.' }
    : s.lastError && s.lastErrorAt && (!s.lastSeenAt || s.lastErrorAt >= s.lastSeenAt)
      ? { tone: 'bad' as const, text: `Connected, but the last request failed: ${s.lastError}` }
      : heard
        ? {
            tone: 'good' as const,
            text: `Connected. Last heard from Comms ${timeAgo(s.lastSeenAt!)}.`,
          }
        : s.lastSeenAt
          ? {
              tone: 'warn' as const,
              text: `Connected, but Comms hasn’t called in ${timeAgo(s.lastSeenAt)}. Is it running?`,
            }
          : {
              tone: 'warn' as const,
              text: 'Secret saved. Waiting for Comms: click Test connection on the app there.',
            };

  return (
    <div className="space-y-6">
      <Section title="Comms">
        <p className="max-w-2xl text-sm text-neutral-600 dark:text-neutral-400">
          Connect{' '}
          <a
            className="underline"
            href="https://github.com/shifulaboratories/comms"
            target="_blank"
            rel="noreferrer"
          >
            Comms
          </a>
          , the shared iMessage inbox, and the two stay in step. Everything goes straight between
          the two apps on your own machines; nothing passes through anyone else.
        </p>
        <div className="mt-4">
          <Rows>
            <Row label="Status">
              <span className="flex items-center gap-2" data-testid="comms-status">
                <Dot tone={status.tone} /> {status.text}
              </span>
            </Row>
            <Row label="People linked">{counts.linked}</Row>
            <Row label="Conversations logged">{counts.logged}</Row>
            {s.commsUrl ? (
              <Row label="Comms address">
                <a
                  className="font-mono underline"
                  href={s.commsUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {s.commsUrl}
                </a>
              </Row>
            ) : null}
          </Rows>
        </div>
      </Section>

      <Section title="Connect in three steps">
        <ol className="list-decimal space-y-5 pl-5 text-sm">
          <li>
            <p>
              In Comms, open <b>Settings → Admin → Apps</b>, choose <b>Install an app by URL</b> and
              paste this address:
            </p>
            <p className="mt-2 flex flex-wrap items-center gap-3">
              <code className="select-all rounded bg-neutral-100 px-2 py-1 font-mono dark:bg-neutral-800">
                {local}
              </code>
              <CopyButton text={local} />
            </p>
            <p className="mt-1 text-neutral-600 dark:text-neutral-400">
              That works when Comms runs on this same Mac.
              {remote ? (
                <>
                  {' '}
                  If Comms runs on another machine in your tailnet, use{' '}
                  <code className="select-all font-mono">{remote}</code>{' '}
                  <CopyButton text={remote} />
                </>
              ) : (
                ' If Comms runs on another machine, turn on Tailscale under Settings → Access and use the https address it gives, followed by /api/comms.'
              )}
            </p>
          </li>
          <li>
            <p className="mb-2">
              Comms shows a <b>signing secret</b> once, right after it installs the app (it starts
              with <code className="font-mono">cps_</code>). Paste it here:
            </p>
            <CommsSecretForm initial={s} />
          </li>
          <li>
            Back in Comms, click <b>Test connection</b> on the app. Its switches there decide what
            syncs: adding new people, logging conversations, updating names, and the card.
          </li>
        </ol>
      </Section>

      <Section title="What stays in step">
        <ul className="list-disc space-y-1 pl-5 text-sm text-neutral-600 dark:text-neutral-400">
          <li>
            <b>Comms → here.</b> When a conversation is closed in Comms, it’s logged as a text touch
            on that person (with a link back), which resets their check-in. Someone who isn’t here
            yet is added and tagged <i>Comms</i>, and emails or numbers Comms knows that you don’t
            are added. Nothing is ever overwritten or deleted.
          </li>
          <li>
            <b>Here → Comms.</b> Every 15 minutes Comms picks up name and company changes you make
            here for people it already knows. Only people linked to Comms are shared.
          </li>
          <li>
            <b>In every conversation,</b> Comms shows this person’s card: circle, when you were last
            in touch, when a check-in is due, and what to bring up next time.
          </li>
        </ul>
      </Section>
    </div>
  );
}
