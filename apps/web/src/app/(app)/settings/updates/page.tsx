import { APP_VERSION } from '@crm/db';
import { Section } from '@/components/ui';
import { Markdown } from '@/components/markdown';
import {
  CheckUpdatesButton,
  RestartButton,
  SwitchVersionButton,
  UpdateButton,
} from '@/components/settings-forms';
import { ago, Dot, Rows, Row, when } from '@/components/settings-ui';
import { currentRelease, runMode, updateStatus } from '@/server/ops/runtime';
import { canUpdateInPlace, checkForUpdate } from '@/server/ops/updates';
import { listVersions } from '@/server/ops/versions';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Updates' };
export const dynamic = 'force-dynamic';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { dateStyle: 'medium' });

export default async function UpdatesPage() {
  await requireUser();
  const [check, { versions }] = await Promise.all([checkForUpdate(), listVersions()]);
  const can = canUpdateInPlace();
  const status = updateStatus();
  const release = currentRelease();
  const running = status?.state === 'running';
  const inPlace = runMode() === 'mac' || runMode() === 'app';
  const short = (sha?: string | null) => (sha ? sha.slice(0, 7) : '');
  const latestLabel = check.latest
    ? (check.latest.version ?? `${check.latest.ref} @ ${short(check.latest.sha)}`)
    : null;

  return (
    <div className="space-y-6">
      <Section title="Version" action={<CheckUpdatesButton />}>
        <Rows>
          <Row label="Running">
            {APP_VERSION}
            {release ? (
              <span className="text-neutral-500">
                {' '}
                ({release.ref} @ {short(release.sha)})
              </span>
            ) : null}
          </Row>
          <Row label="Latest">
            {check.error ? (
              <span className="text-red-600 dark:text-red-400">Couldn’t check: {check.error}</span>
            ) : (
              <span className="flex items-center gap-2">
                <Dot tone={check.available ? 'warn' : 'good'} />
                {check.available ? `${latestLabel} is available` : 'You’re up to date'}
                <span className="text-neutral-500">· checked {ago(check.checkedAt)}</span>
              </span>
            )}
          </Row>
          {check.channel !== 'release' ? (
            <Row label="Following">
              the <span className="font-mono">{check.channel}</span> branch
            </Row>
          ) : null}
        </Rows>
      </Section>

      <Section title="Update">
        {running || (check.available && can.ok) ? (
          <UpdateButton
            target={latestLabel ?? 'latest'}
            running={running}
            app={runMode() === 'app'}
          />
        ) : check.available ? (
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{can.reason}</p>
        ) : (
          <p className="text-sm text-neutral-500">Nothing to do.</p>
        )}
        {status && !running ? (
          <div className="mt-4 space-y-2 border-t border-neutral-100 pt-3 text-sm dark:border-neutral-800">
            <p className="flex items-center gap-2">
              <Dot
                tone={
                  status.state === 'done' ? 'good' : status.state === 'rolled-back' ? 'warn' : 'bad'
                }
              />
              Last update: {status.step}
              {status.finishedAt ? ` · ${when(status.finishedAt)}` : ''}
            </p>
            {status.error ? (
              <p className="text-neutral-600 dark:text-neutral-400">{status.error}</p>
            ) : null}
            {status.logTail ? (
              <details>
                <summary className="cursor-pointer text-neutral-500">Log</summary>
                <pre className="mt-2 max-h-64 overflow-auto rounded bg-neutral-100 p-2 text-xs dark:bg-neutral-950">
                  {status.logTail}
                </pre>
              </details>
            ) : null}
          </div>
        ) : null}
      </Section>

      {versions.length ? (
        <Section title="All versions">
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {versions.map((v) => (
              <li key={v.version} className="space-y-2 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <h3 className="font-medium">{v.version}</h3>
                  {v.direction === 'current' ? (
                    <span className="text-emerald-700 dark:text-emerald-400">You’re on this</span>
                  ) : v.latest ? (
                    <span className="text-neutral-600 dark:text-neutral-400">Newest</span>
                  ) : null}
                  {v.publishedAt ? (
                    <span className="text-neutral-500">{day(v.publishedAt)}</span>
                  ) : null}
                </div>
                {v.notes ? (
                  <details open={v.direction === 'newer' && v.latest}>
                    <summary className="cursor-pointer text-sm text-neutral-600 dark:text-neutral-400">
                      What changed
                    </summary>
                    <div className="mt-2">
                      <Markdown body={v.notes} />
                    </div>
                  </details>
                ) : null}
                {v.direction === 'current' ||
                running ||
                // The Update button above does this one.
                (v.latest && check.available && can.ok) ? null : v.blocked ? (
                  <p className="text-sm text-neutral-600 dark:text-neutral-400">{v.blocked}</p>
                ) : (
                  <SwitchVersionButton
                    version={v.version}
                    older={v.direction === 'older'}
                    loses={v.loses}
                    inPlace={inPlace}
                  />
                )}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {inPlace ? (
        <Section title="Restart">
          <p className="mb-3 text-sm text-neutral-500">
            Stops and starts the app. It also restarts on its own if it crashes or stops answering.
          </p>
          <RestartButton />
        </Section>
      ) : null}
    </div>
  );
}
