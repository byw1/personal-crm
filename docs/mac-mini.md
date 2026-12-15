# Running on a Mac mini

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/byw1/personal-crm/main/scripts/mac/install.sh | bash
```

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

## Where things are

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

**Settings → Access** lists every address with a QR code:

- **Tailscale** (recommended): a private `https://<mac>.<tailnet>.ts.net`
  address that works anywhere your phone has Tailscale, with nothing open to
  the internet. Install Tailscale on the Mac and the phone, sign in to the same
  account, enable HTTPS certificates in the Tailscale admin's DNS page, then
  press “Turn on https with Tailscale”.
- **`http://crm.local:3100`**: announced over Bonjour by the service, for
  devices on the same Wi-Fi.
- **The LAN address** (`http://192.168.x.x:3100`), which can change when the
  router restarts.

## Backups

Every night after 03:00 (or as soon as the Mac wakes, if it slept through),
the CRM copies its database to the backup folder and keeps the newest 14.
**Settings → Backups** picks the folder (an external drive or iCloud Drive is
best), shows when the last backup ran, and restores any backup with one
click. A restore first backs up what it replaces, so it can be undone from the
same list, and an older backup is brought forward to the current version.

If macOS blocks the backup folder (external drives and iCloud Drive are
protected), the page says so: add the Node shown there under System Settings
→ Privacy & Security → Full Disk Access.

## Updates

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

## crmctl

The installer puts a command at
`~/Library/Application Support/personal-crm-app/bin/crmctl`:

```
crmctl status      what's running, health, last update
crmctl update      same as the Update button (--ref v0.3.0 for a specific one)
crmctl rollback    back to the previous release and its database copy
crmctl restart     restart the app
crmctl stop/start  stop or start the service (asks for your password)
crmctl logs        the end of the log
crmctl uninstall   remove the service and app files; your data stays
```
