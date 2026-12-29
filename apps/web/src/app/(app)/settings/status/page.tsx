import { BRAND } from '@crm/brand';
import { Section } from '@/components/ui';
import { ago, Dot, formatBytes, formatDuration, Rows, Row, when } from '@/components/settings-ui';
import { systemStatus } from '@/server/ops/status';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Status' };
export const dynamic = 'force-dynamic';

const MODE = {
  app: `${BRAND.name} for Mac`,
  mac: process.platform === 'darwin' ? 'Mac service (launchd)' : 'Background service (crmctl)',
  docker: 'Docker',
  source: 'From source',
} as const;

export default async function StatusPage() {
  await requireUser();
  const s = systemStatus();
  const sup = s.supervisor;
  const schema = s.database.schema;
  const low = (d: { freeBytes: number; totalBytes: number } | null) =>
    d ? d.freeBytes < 2 * 1024 ** 3 || d.freeBytes / d.totalBytes < 0.05 : false;

  return (
    <div className="space-y-6">
      <Section
        title="App"
        action={
          <a href="/api/settings/logs" className="text-sm text-neutral-500 hover:underline">
            Download logs
          </a>
        }
      >
        <Rows>
          <Row label="Version">
            {s.version}
            {s.commit ? <span className="text-neutral-500"> ({s.commit.slice(0, 7)})</span> : null}
          </Row>
          <Row label="Running as">{MODE[s.mode]}</Row>
          {sup ? (
            <Row label="Service">
              <span className="flex items-center gap-2">
                <Dot
                  tone={sup.state === 'running' ? 'good' : sup.state === 'blocked' ? 'bad' : 'warn'}
                />
                {sup.state}
                {sup.restarts ? ` · restarted ${sup.restarts}× since ${when(sup.since)}` : ''}
              </span>
              {sup.message ? <span className="block text-neutral-500">{sup.message}</span> : null}
              {sup.lastExit ? (
                <span className="block text-neutral-500">
                  Last stop: {sup.lastExit.during} exited (
                  {sup.lastExit.signal ?? sup.lastExit.code}) {ago(sup.lastExit.at)}
                </span>
              ) : null}
            </Row>
          ) : null}
          <Row label="Up for">
            {formatDuration(s.processUptimeSec)}
            <span className="text-neutral-500"> · Mac up {formatDuration(s.machineUptimeSec)}</span>
          </Row>
          {s.jobs.mode === 'process' ? (
            <Row label="Background work">
              <span className="flex items-center gap-2">
                <Dot tone={s.jobs.running ? 'good' : 'bad'} />
                {s.jobs.running ? 'running in its own process' : 'restarting'}
                {s.jobs.restarts ? ` · restarted ${s.jobs.restarts}×` : ''}
              </span>
            </Row>
          ) : null}
          <Row label="Node">
            {s.node} · {s.platform} · {formatBytes(s.memory.rss)} used
          </Row>
        </Rows>
      </Section>

      <Section title="Data">
        <Rows>
          <Row label="Database">
            <span className="flex items-center gap-2">
              <Dot tone={schema.state === 'ok' ? 'good' : 'bad'} />
              {formatBytes(s.database.sizeBytes)}
              {s.database.walBytes
                ? ` (+${formatBytes(s.database.walBytes)} not yet merged)`
                : ''}{' '}
              · {schema.state === 'ok' ? 'schema current' : `schema ${schema.state}`}
              {s.database.encrypted ? ' · encrypted' : ''}
            </span>
            <span className="block break-all font-mono text-xs text-neutral-500">
              {s.database.path}
            </span>
          </Row>
          <Row label="Free disk">
            {s.disks.data ? (
              <span className="flex items-center gap-2">
                <Dot tone={low(s.disks.data) ? 'bad' : 'good'} />
                {formatBytes(s.disks.data.freeBytes)} of {formatBytes(s.disks.data.totalBytes)}
              </span>
            ) : (
              '—'
            )}
          </Row>
          <Row label="Backups">
            <span className="flex items-center gap-2">
              <Dot tone={s.backups.health} />
              {s.backups.lastOk ? `Last good backup ${ago(s.backups.lastOk.at)}. ` : ''}
              {s.backups.health === 'good' ? '' : s.backups.text}
            </span>
            {s.disks.backups && s.disks.backups.path !== s.disks.data?.path ? (
              <span className="block text-neutral-500">
                {formatBytes(s.disks.backups.freeBytes)} free where backups go
              </span>
            ) : null}
          </Row>
          {schema.last ? (
            <Row label="Last upgrade">
              {schema.last.fromVersion ?? 'new'} → {schema.last.toVersion}{' '}
              {schema.last.ok === false ? `failed: ${schema.last.error}` : ''}
              {schema.last.finishedAt ? (
                <span className="text-neutral-500"> · {ago(schema.last.finishedAt)}</span>
              ) : null}
            </Row>
          ) : null}
        </Rows>
      </Section>

      <Section title={`Recent errors (${s.errors.length})`}>
        {s.errors.length === 0 ? (
          <p className="flex items-center gap-2 text-sm">
            <Dot tone="good" /> None.
          </p>
        ) : (
          <ul className="space-y-2 text-xs">
            {s.errors.map((e, i) => (
              <li key={`${e.at}-${i}`}>
                <div className="text-neutral-500">{when(e.at)}</div>
                <pre className="mt-0.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-neutral-100 p-2 dark:bg-neutral-950">
                  {e.message}
                </pre>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
