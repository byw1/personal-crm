import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BRAND } from '@crm/brand';
import { backupConfig, backupDir, backupHistory, getDb, listBackups } from '@crm/db';
import { backupHealth } from '@/server/ops/status';
import { BackupNowButton, BackupSettingsForm, RestoreButton } from '@/components/settings-forms';
import { Dot, Row, Rows, formatBytes, when } from '@/components/settings-ui';
import { Section } from '@/components/ui';

export const metadata = { title: 'Backups' };

const KIND_LABEL: Record<string, string> = {
  nightly: 'Nightly',
  manual: 'By hand',
  'before-restore': 'Before a restore',
  upgrade: 'Before an update',
  other: 'Other',
};

/** Places worth suggesting for the backup folder: iCloud Drive and plugged-in drives. */
function folderSuggestions(): { label: string; path: string }[] {
  const out: { label: string; path: string }[] = [];
  const icloud = join(homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
  if (existsSync(icloud)) {
    out.push({ label: 'iCloud Drive', path: join(icloud, `${BRAND.name} backups`) });
  }
  try {
    for (const v of readdirSync('/Volumes')) {
      if (v === 'Macintosh HD' || v.startsWith('.')) continue;
      out.push({ label: v, path: join('/Volumes', v, `${BRAND.name} backups`) });
    }
  } catch {
    // Not a Mac, or nothing mounted.
  }
  return out;
}

export default async function BackupsPage({
  searchParams,
}: {
  searchParams: Promise<{ restored?: string }>;
}) {
  const { restored } = await searchParams;
  const db = getDb();
  const config = backupConfig(db);
  const history = backupHistory(db);
  const health = backupHealth(history.lastOk, history.last, config.enabled);
  const files = [...new Set([config.dir, backupDir()])].flatMap((d) => listBackups(d));
  const seen = new Set<string>();
  const list = files.filter((f) => !seen.has(f.name) && seen.add(f.name));

  return (
    <div className="space-y-6">
      {restored ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          Restored {restored}. What was here before is in the list as “Before a restore”.
        </p>
      ) : null}

      <Section title="Nightly backups">
        <p className="mb-3 flex items-center gap-2 text-sm">
          <Dot tone={health.health} /> {health.text}
        </p>
        <Rows>
          <Row label="Last good backup">
            {history.lastOk
              ? `${when(history.lastOk.at)} (${formatBytes(history.lastOk.sizeBytes)})`
              : 'Never'}
          </Row>
          <Row label="Folder">
            <span className="font-mono text-xs">{config.dir}</span>
          </Row>
        </Rows>
        <div className="mt-3">
          <BackupNowButton />
        </div>
      </Section>

      <Section title="Settings">
        <BackupSettingsForm
          dir={config.custom ? config.dir : null}
          defaultDir={backupDir()}
          keep={config.keep}
          hour={config.hour}
          enabled={config.enabled}
          suggestions={folderSuggestions()}
        />
      </Section>

      <Section title="Restore">
        <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
          Restoring replaces everything with that backup. What’s here now is backed up first, so a
          restore can be undone from this list. A backup from an older version is brought up to date
          as it’s restored.
        </p>
        {list.length === 0 ? (
          <p className="text-sm text-neutral-500">No backups yet.</p>
        ) : (
          <ul className="divide-y divide-neutral-100 text-sm dark:divide-neutral-800">
            {list.map((f) => (
              <li key={f.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 flex-1">
                  {when(f.at)}
                  <span className="text-neutral-500">
                    {' '}
                    · {KIND_LABEL[f.kind] ?? f.kind} · {formatBytes(f.sizeBytes)}
                  </span>
                </span>
                <RestoreButton name={f.name} label={when(f.at)} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
