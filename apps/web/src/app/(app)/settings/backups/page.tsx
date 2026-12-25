import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BRAND } from '@crm/brand';
import {
  backupConfig,
  backupDir,
  backupHistory,
  backupsEncrypted,
  getDb,
  listBackups,
} from '@crm/db';
import { Section } from '@/components/ui';
import {
  BackupEncryptionForm,
  BackupNowButton,
  BackupSettingsForm,
  RestoreButton,
} from '@/components/settings-forms';
import { ago, Dot, formatBytes, Row, Rows, when } from '@/components/settings-ui';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Backups' };
export const dynamic = 'force-dynamic';

/** Places worth backing up to that this Mac has: iCloud Drive and external drives. */
function folderSuggestions(): { label: string; path: string }[] {
  const out: { label: string; path: string }[] = [];
  const icloud = join(homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
  if (existsSync(icloud))
    out.push({ label: 'iCloud Drive', path: join(icloud, `${BRAND.name} backups`) });
  try {
    for (const vol of readdirSync('/Volumes')) {
      if (vol === 'Macintosh HD' || vol.startsWith('.')) continue;
      out.push({ label: vol, path: join('/Volumes', vol, `${BRAND.name} backups`) });
    }
  } catch {
    /* not a Mac */
  }
  return out;
}

const KIND_LABEL: Record<string, string> = {
  nightly: 'Nightly',
  manual: 'Manual',
  'before-restore': 'Before a restore',
  upgrade: 'Before an update',
  other: 'Other',
};

export default async function BackupsPage({
  searchParams,
}: {
  searchParams: Promise<{ restored?: string }>;
}) {
  await requireUser();
  const sp = await searchParams;
  const db = getDb();
  const config = backupConfig(db);
  const history = backupHistory(db);
  const encrypted = backupsEncrypted(db);
  const dirs = [...new Set([config.dir, backupDir()])];
  const files = dirs.flatMap((d) => listBackups(d)).sort((a, b) => (a.at < b.at ? 1 : -1));

  return (
    <div className="space-y-6">
      {sp.restored ? (
        <p
          role="status"
          className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          Restored from {sp.restored}. What you had before is in the list below as “Before a
          restore”.
        </p>
      ) : null}

      <Section title="Status" action={<BackupNowButton />}>
        <Rows>
          <Row label="Last backup">
            {history.lastOk ? (
              <span className="flex items-center gap-2">
                <Dot tone="good" />
                {ago(history.lastOk.at)} · {formatBytes(history.lastOk.sizeBytes)}
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <Dot tone="warn" /> None yet
              </span>
            )}
          </Row>
          {history.last && !history.last.ok ? (
            <Row label="Last try">
              <span className="text-red-600 dark:text-red-400">
                Failed {ago(history.last.at)}: {history.last.error}
              </span>
            </Row>
          ) : null}
          <Row label="Folder">
            <span className="break-all font-mono text-xs">{config.dir}</span>
          </Row>
          <Row label="Encryption">
            {encrypted ? 'On: new backups need the passphrase to open' : 'Off'}
          </Row>
        </Rows>
      </Section>

      <Section title="Schedule and folder">
        <BackupSettingsForm
          dir={config.custom ? config.dir : null}
          defaultDir={backupDir()}
          keep={config.keep}
          hour={config.hour}
          enabled={config.enabled}
          suggestions={folderSuggestions()}
        />
      </Section>

      <Section title="Encrypt backups">
        <BackupEncryptionForm enabled={encrypted} />
      </Section>

      <Section title={`Backups${files.length ? ` · ${files.length}` : ''}`}>
        {files.length === 0 ? (
          <p className="text-sm text-neutral-500">No backups yet.</p>
        ) : (
          <ul className="divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
            {files.map((f) => (
              <li key={f.file} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{when(f.at)}</span>{' '}
                  <span className="text-neutral-500">
                    · {KIND_LABEL[f.kind] ?? f.kind} · {formatBytes(f.sizeBytes)}
                    {f.encrypted ? ' · encrypted' : ''}
                  </span>
                </span>
                <RestoreButton name={f.name} label={when(f.at)} encrypted={f.encrypted} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
