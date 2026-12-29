# Backups and restore

The whole CRM is one database file on the Mac:
`~/Library/Application Support/personal-crm/crm.sqlite`. Back that up and you
have everything.

## Nightly backups

Every night after 03:00 the CRM copies the database to the backup folder and
keeps the newest 14. If the Mac was asleep, it catches up when it wakes.

**Settings → Backups** (in the CRM) or **Backups** (in the Mac app's window)
shows when the last one ran and lets you:

- **Pick the folder.** An external drive or iCloud Drive is best, so a copy
  lives off the Mac's own disk. The page suggests the ones it finds.
- **Add a second folder**, on another disk or in a cloud drive. Every backup is
  copied there too, so losing one place never loses your data.
- **Change how many to keep** and the hour.
- **Back up now**, say before a big import.

If macOS blocks the folder (external drives and iCloud Drive are protected),
the page says so. Allow the app under **System Settings → Privacy & Security →
Full Disk Access**.

## Test restores

A backup you've never restored is a guess. So once a week the CRM restores the
newest one in each folder to a scratch copy, checks nothing is damaged and counts
your people. **Test restore** shows the result, and **Test now** does it on the
spot. Your own data isn't touched.

A dot on **Settings → Status** turns amber or red if backups are off, failing,
more than two days old, or didn't pass that test. If it goes red you get a
notification too.

Updates take their own copy of the database before they change anything, and
put it back by themselves if the new version doesn't start.

## Restore a backup

On **Settings → Backups** (or the Mac app's Backups screen), find the backup
in the list and press **Restore**. It replaces everything with that backup.

- What's there now is backed up first (listed as "Before a restore"), so a
  restore can itself be undone from the same list.
- A backup from an older version is brought up to date as it's restored.
- You stay signed in.

Only want one person or note back? Look in the **Trash** first: deleted
things wait there until you empty it.

## Encrypt this CRM

**Settings → Backups → Encrypt this CRM** locks the database and its backups, so
someone who copies the folder, or finds an old drive, can't read them.

1. Press **Set up encryption**. You get a **recovery key**: eight groups of four
   letters and digits.
2. Save it in your password manager, or on paper somewhere safe.
3. Type its last four characters and your password, and press **Encrypt my data**.

Nothing else changes. Your Mac remembers the key, so the CRM opens by itself. You
need the recovery key to open your data or a backup on another machine. It isn't the same as the
recovery codes that reset a forgotten password. **If you
lose both the key and this Mac, nobody can get your data back.** While the Mac
works, **Show recovery key** shows it again.

Turn it off in the same place whenever you like. Do that first if you want to go
back to a version older than 0.2.0.

## Move to a new Mac

Either:

- **From a backup.** Install the app on the new Mac and go through the
  welcome, pointing the backup folder at the drive (or iCloud Drive folder)
  that holds the old Mac's backups. Open **Settings → Backups**, and restore
  the newest one. Sign in with your old email and password.
- **By copying the folder.** Quit the app on both Macs. Copy
  `~/Library/Application Support/personal-crm/` from the old Mac to the same
  place on the new one, then open the app.

If you encrypted the CRM, the new Mac asks for your recovery key: once at the
start if you copied the folder, or when you restore the backup.

Passkeys are tied to the address you sign in at, so if the new Mac has a
different Tailscale name, sign in with your password once and add a passkey
again. Shortcuts need the new address and a new key.

## Take everything out

**Import & export → Export** downloads everything as JSON (notes, touches,
reminders, the lot), your people as a CSV for Numbers or Excel, or as vCards
for Apple or Google Contacts. Your data is yours, whenever you like.
