import { APP_VERSION } from '@crm/db';
import { Section } from '@/components/ui';
import { CheckUpdatesButton, RestartButton, UpdateButton } from '@/components/settings-forms';
import { ago, Dot, Rows, Row, when } from '@/components/settings-ui';
import { currentRelease, previousRelease, runMode, updateStatus } from '@/server/ops/runtime';
import { canUpdateInPlace, checkForUpdate } from '@/server/ops/updates';

export const metadata = { title: 'Updates' };
export const dynamic = 'force-dynamic';

export default async function UpdatesPage() {
  const check = await checkForUpdate();
  const can = canUpdateInPlace();
  const status = updateStatus();
  const release = currentRelease();
  const previous = previousRelease();
  const running = status?.state === 'running';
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
          {previous && runMode() === 'mac' ? (
            <Row label="Previous">
              {previous.version} ({short(previous.sha)}). Roll back with{' '}
              <span className="font-mono">crmctl rollback</span>.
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

      {runMode() === 'mac' || runMode() === 'app' ? (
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
