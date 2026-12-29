import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BRAND } from '@crm/brand';
import {
  backupConfig,
  backupDir,
  backupHistory,
  backupsEncrypted,
  backupsUseRecoveryKey,
  countUnlockedBackups,
  encryptionStatus,
  getDb,
  keyFromEnvironment,
} from '@crm/db';
import { Section } from '@/components/ui';
import {
  BackupEncryptionForm,
  BackupNowButton,
  BackupSettingsForm,
  RestoreButton,
  TestBackupsButton,
} from '@/components/settings-forms';
import { DockerSteps, EncryptedPanel, EncryptForm } from '@/components/encryption-settings';
import { allBackups, onDataDisk } from '@/server/ops/backup-files';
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
  'before-encryption': 'Before encryption changed',
  upgrade: 'Before an update',
  other: 'Other',
};

const KEY_PLACE: Record<string, string> = {
  keychain: 'This Mac keeps the key in its Keychain.',
  file: 'This machine keeps the key in a private file outside the data folder.',
  environment: 'The key comes from CRM_DATABASE_KEY.',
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
  const usesRecoveryKey = backupsUseRecoveryKey(db);
  const files = allBackups(config);
  const encryption = encryptionStatus();
  const unlocked = countUnlockedBackups();
  const lastSecond = history.last?.second;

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
          <Row label="Second folder">
            {config.secondDir ? (
              <>
                <span className="break-all font-mono text-xs">{config.secondDir}</span>
                <span className="flex items-center gap-2">
                  <Dot
                    tone={lastSecond?.ok === false ? 'bad' : history.secondOkAt ? 'good' : 'warn'}
                  />
                  {lastSecond?.ok === false
                    ? `The last copy failed: ${lastSecond.error}`
                    : history.secondOkAt
                      ? `Last copy ${ago(history.secondOkAt)}`
                      : 'The next backup is copied there'}
                </span>
                {onDataDisk(config.secondDir) ? (
                  <span className="block text-amber-700 dark:text-amber-400">
                    This is on the same disk as your data, so it won’t help if that disk fails.
                  </span>
                ) : null}
              </>
            ) : (
              'None. A copy on another disk or in a cloud drive keeps your data safe if this one is lost.'
            )}
          </Row>
          <Row label="Encryption">
            {encrypted
              ? `On: opening one elsewhere takes your ${usesRecoveryKey ? 'recovery key' : 'passphrase'}`
              : 'Off'}
          </Row>
        </Rows>
      </Section>

      <Section title="Test restore" action={files.length ? <TestBackupsButton /> : null}>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Once a week the newest backup in each folder is restored to a scratch copy and checked, so
          you know it works before you need it. Your data isn’t touched.
        </p>
        {history.check ? (
          <Rows>
            {history.check.places.map((p) => (
              <Row key={p.place} label={p.place === 'main' ? 'Backup folder' : 'Second folder'}>
                <span className="flex items-center gap-2">
                  <Dot tone={p.ok ? 'good' : 'bad'} />
                  {p.ok
                    ? `Restored ${ago(history.check!.at)}: ${p.people} ${p.people === 1 ? 'person' : 'people'}, nothing damaged`
                    : p.error}
                </span>
              </Row>
            ))}
          </Rows>
        ) : (
          <p className="mt-2 text-sm">The first test runs shortly after your first backup.</p>
        )}
      </Section>

      <Section title="Schedule and folder">
        <BackupSettingsForm
          dir={config.custom ? config.dir : null}
          secondDir={config.secondDir}
          defaultDir={backupDir()}
          keep={config.keep}
          hour={config.hour}
          enabled={config.enabled}
          suggestions={folderSuggestions()}
        />
      </Section>

      <Section title="Encrypt this CRM" id="encryption">
        {encryption.on ? (
          <div className="space-y-4">
            <p className="flex items-center gap-2 text-sm">
              <Dot tone="good" /> Your data is encrypted. {KEY_PLACE[encryption.place!]}
            </p>
            <EncryptedPanel older={unlocked} />
          </div>
        ) : encryption.ready ? (
          <EncryptForm keyGiven={!!keyFromEnvironment()} older={unlocked} />
        ) : (
          <DockerSteps />
        )}
      </Section>

      <Section title="Encrypt backups">
        <BackupEncryptionForm enabled={encrypted} recoveryKey={usesRecoveryKey} />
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
                    {f.alsoSecond ? ' · in both folders' : f.onlySecond ? ' · second folder' : ''}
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
