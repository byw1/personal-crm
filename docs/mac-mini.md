# Running on a Mac mini

## The Mac app (recommended)

Download **Personal CRM for Mac** from the
[latest release](https://github.com/byw1/personal-crm/releases/latest):
`personal-crm-mac-apple-silicon.dmg` for an M-series Mac, or
`personal-crm-mac-intel.dmg` for an older one. Open it and drag the app to
**Applications**.

Until the app is signed with an Apple Developer ID, macOS blocks the first
launch. Right-click the app in Applications and choose **Open**, then **Open**
again (on macOS 15, open it once, then go to System Settings → Privacy &
Security and press **Open Anyway**). After that it opens normally.

The app has everything inside it, Node.js and the CRM, so there is nothing
else to install. On first launch a short welcome asks:

1. **Where to keep backups**: an external drive, iCloud Drive or the default
   folder.
2. **Keep it running**: start at login, keep the Mac awake, and start again
   after a power cut (that last one asks for your password once). For a Mac
   mini with no one logged in, turn on automatic login in Users & Groups; the
   welcome screen links there.
3. **Your phone**: a QR code to open the CRM on your phone, and a button to
   turn on https through Tailscale if it's installed.

Then it lives in the menu bar. The menu shows whether the CRM is running, the
last backup and your phone address, and opens the CRM or the app window. The
window has **Home**, **Phone & devices** (every address with a QR code),
**Backups**, **Updates** and **Status**. The app restarts the CRM if it crashes
or stops answering.

### Updates in the app

The app checks GitHub releases for a newer version. **Update** downloads the
disk image, checks it, copies your database, swaps in the new app and opens
it. **All versions** goes to any other release the same way, older ones too
([going back](updating.md#going-back-to-an-older-version)).
If the new version doesn't come up healthy within three minutes, it puts
the old app **and the database copy** back and opens the old version. The
Update button in the CRM's own Settings → Updates page does the same thing.

### Building it yourself

`apps/mac/scripts/build.sh` on a Mac with Xcode, Node 22 and pnpm builds the
app and the `.dmg`. See [apps/mac/README.md](../apps/mac/README.md).

### Apple Contacts and your calendar

In the app, open **Contacts & Calendar** and turn on either switch. macOS
asks for permission once. The app then reads Contacts and the last 30 days of
every calendar on the Mac (iCloud, Google, Exchange: whatever you added in
Calendar's settings) whenever they change and every 15 minutes, and the CRM
lists what it found on **Suggestions**: people to add, details to fill in, and
meetings to log as "Met". Nothing changes until you accept, unless you turn
on "Log meetings by myself" there. Nothing leaves the Mac.

If you said no to the permission prompt, turn it on again in System Settings →
Privacy & Security → Contacts (or Calendars). Unsigned builds may ask again
after an update.

## Without the app: the command-line install

For a Mac you only reach over SSH, or if you'd rather run the CRM as a
background service that starts at boot before anyone logs in:

```bash
curl -fsSL https://raw.githubusercontent.com/byw1/personal-crm/main/scripts/mac/install.sh | bash
```

Use one or the other, not both: they share the same data folder.

The installer:

1. Downloads Node 22 into its own folder (checksum-verified), so a Homebrew
   upgrade can never break the app.
2. Downloads the newest release (or `main` until there is one), installs its
   dependencies and builds it.
3. Installs a launchd service that starts the CRM **at boot, before anyone logs
   in**, and restarts it if it crashes or stops answering. That needs your
   password once. `CRM_SERVICE=agent` starts it at login instead, with no
   password.
4. Offers to serve it over https on your tailnet, and to keep the Mac awake and
   start it again after a power cut.
5. Opens it in your browser.

Run the same command again to repair or reinstall. Options go in front of
`bash`, e.g. `curl … | CRM_REF=v0.2.0 bash`:

| Variable      | What it does                                                   |
| ------------- | -------------------------------------------------------------- |
| `CRM_REF`     | A release tag or branch to install (and follow, for a branch). |
| `CRM_SERVICE` | `agent` to start at login rather than at boot.                 |
| `CRM_PORT`    | Port, default 3100.                                            |
| `CRM_YES`     | `1` answers yes to every question.                             |

## Where things are (command-line install)

| What                 | Where                                                  |
| -------------------- | ------------------------------------------------------ |
| Your data            | `~/Library/Application Support/personal-crm/`          |
| Logs                 | `…/personal-crm/logs/crm.log` (rotated at 10 MB)       |
| The app and its Node | `~/Library/Application Support/personal-crm-app/`      |
| The service          | `/Library/LaunchDaemons/com.personal-crm.server.plist` |

The app folder holds one folder per release under `releases/`, with
`current` and `previous` pointing at two of them. Deleting the app folder
never touches your data.

## Reaching it from your phone and laptop

**Phone & devices** in the app, or **Settings → Access** in the CRM, lists every address with a QR code:

- **Tailscale** (recommended): a private `https://<mac>.<tailnet>.ts.net`
  address that works anywhere your phone has Tailscale, with nothing open to
  the internet. Install Tailscale on the Mac and the phone, sign in to the same
  account, enable HTTPS certificates in the Tailscale admin's DNS page, then
  press “Turn on https with Tailscale”. (Only Claude on the web needs more than
  this, and it's off unless you turn it on: [claude.md](claude.md).)
- **`http://crm.local:3100`**: announced over Bonjour by the app or the service, for
  devices on the same Wi-Fi.
- **The LAN address** (`http://192.168.x.x:3100`), which can change when the
  router restarts.

## Backups

Every night after 03:00 (or as soon as the Mac wakes, if it slept through),
the CRM copies its database to the backup folder and keeps the newest 14.
**Settings → Backups** picks the folder (an external drive or iCloud Drive is
best), shows when the last backup ran, and restores any backup with one
click. A restore first backs up what it replaces, so it can be undone from the
same list, and an older backup is brought forward to the current version. A
second folder gets a copy of every backup, and once a week the newest one is
restored to a scratch copy to check that it works.

**Encrypt this CRM** on the same page locks the database and its backups with a
recovery key. The Mac app keeps the key in the Keychain. The command-line install
starts before anyone signs in, when the Keychain is locked, so it uses a private
file in `~/.config/personal-crm`; turn FileVault on too. Details:
[security.md](security.md#encrypted-data).

If macOS blocks the backup folder (external drives and iCloud Drive are
protected), the page says so. With the Mac app, allow it under System Settings
→ Privacy & Security → Full Disk Access (the Backups screen has a button that
opens it); with the command-line install, add the Node shown on the page.

## Updates (command-line install)

**Settings → Updates** checks GitHub for a newer release. **Update** builds it
next to the running version while the CRM keeps working, then:

1. stops the app and copies the database,
2. switches to the new release and starts it (it upgrades the database),
3. waits for its health check, and
4. if it doesn't come up healthy, puts the old release **and the database
   copy** back and starts the old version again.

The page shows progress, and the result stays there with the log if it rolled
back.

## Status

**Settings → Status** shows the version, whether the service is running and
how often it restarted, database size, free disk, backup health, recent errors,
and a **Download logs** link.

## crmctl (command-line install)

The installer puts a command at
`~/Library/Application Support/personal-crm-app/bin/crmctl`:

```
crmctl status      what's running, health, last update
crmctl update      same as the Update button (--ref v0.3.0 for a specific one)
crmctl versions    every release, and which one this is
crmctl use 0.2.0   move to that release, newer or older, keeping your data
crmctl rollback    back to the previous release, keeping your data
crmctl restart     restart the app
crmctl stop/start  stop or start the service (asks for your password)
crmctl logs        the end of the log
crmctl uninstall   remove the service and app files; your data stays
```
