# Backups and restore

The whole CRM is one database file on the Mac:
`~/Library/Application Support/personal-crm/crm.sqlite`. Back that up and you
have everything, files and photos included.

## Nightly backups

Every night after 03:00 the CRM copies the database to the backup folder and
keeps the newest 14. If the Mac was asleep, it catches up when it wakes.

**Settings → Backups** (in the CRM) or **Backups** (in the Mac app's window)
shows when the last one ran and lets you:

- **Pick the folder.** An external drive or iCloud Drive is best, so a copy
  lives off the Mac's own disk. The page suggests the ones it finds.
- **Change how many to keep** and the hour.
- **Back up now**, say before a big import.

Every backup is a full copy, so files count once in each: 500 MB of photos with
14 backups kept needs about 7 GB. **Import & export** shows how much your files
take up. Photos are made smaller as you add them.

If macOS blocks the folder (external drives and iCloud Drive are protected),
the page says so. Allow the app under **System Settings → Privacy & Security →
Full Disk Access**.

A dot on **Settings → Status** turns amber or red if backups are off, failing,
or more than two days old.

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

## Move to a new Mac

Either:

- **From a backup.** Install the app on the new Mac and go through the
  welcome, pointing the backup folder at the drive (or iCloud Drive folder)
  that holds the old Mac's backups. Open **Settings → Backups**, and restore
  the newest one. Sign in with your old email and password.
- **By copying the folder.** Quit the app on both Macs. Copy
  `~/Library/Application Support/personal-crm/` from the old Mac to the same
  place on the new one, then open the app.

Passkeys are tied to the address you sign in at, so if the new Mac has a
different Tailscale name, sign in with your password once and add a passkey
again. Shortcuts need the new address and a new key.

## Take everything out

**Import & export → Export** downloads everything as JSON (notes, touches,
reminders, the lot), your people as a CSV for Numbers or Excel, or as vCards
for Apple or Google Contacts. Once you have files, **Everything with files**
downloads the JSON and every file in one zip. Your data is yours, whenever you like.
