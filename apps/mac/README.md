# The Mac app

A native menu bar app (SwiftUI, macOS 13+) that runs the CRM on a Mac mini.
It carries its own Node.js and the built CRM inside the `.app`, so installing
it is drag-to-Applications. For people: see [docs/mac-mini.md](../../docs/mac-mini.md).

## Build

On a Mac with Xcode (or the Command Line Tools), Node 22 and pnpm:

```bash
apps/mac/scripts/build.sh
open "apps/mac/build/Personal CRM.app"
```

The script downloads Node (checksum-checked), builds the CRM in a clean copy,
drops dev dependencies, builds the Swift app, assembles the bundle, signs it
(ad hoc unless `CODESIGN_IDENTITY` is set) and makes the `.dmg`. For
Swift-only changes, `SKIP_SERVER=1` reuses the last server build.

`.github/workflows/mac-app.yml` does the same on Apple silicon and Intel
runners for every pull request, runs the app once with `--self-test`, and on a
`v*` tag (made by the Release workflow, see [docs/versioning.md](../../docs/versioning.md)) attaches `personal-crm-mac-apple-silicon.dmg` and
`personal-crm-mac-intel.dmg` to the release. Those names are what the app's
updater looks for.

### Signing

Without an Apple Developer account the app is signed ad hoc, and macOS makes
people allow it once in System Settings. With one, releases are signed and
notarized and simply open: [docs/mac-signing.md](../../docs/mac-signing.md) has
the steps. `scripts/signing.sh` does the work, and the **Check Mac signing**
workflow proves the secrets are right without making a release.

## Quick capture (⌥Space)

Press ⌥Space in any app to open a small panel, type "Coffee with Sarah,
follow up in 2 weeks" and press Return. Before you save it shows who it
matched; click a name to pick someone else or add a new person. Esc or a
click elsewhere closes it. The shortcut (or Off) is on the **Quick capture**
screen. It's a Carbon hot key, so it needs no Accessibility permission and
sees only its own key. Code: `Sources/CRMMac/QuickCapture.swift`; server side
`/api/local/capture/{preview,save}` (apps/web/src/server/model/local-capture.ts),
which reads the line exactly like the web Capture box.

## Apple Photos faces

On **Contacts & Calendar**, the Apple Photos card links the names you've put
on faces in Photos (People & Pets) to people. Photos has no public API for
faces, so the app reads a copy of `Photos.sqlite` from the library, which
needs **Full Disk Access** (the card links to the setting). It sends only
names, photo counts and dates to `/api/local/photos/sync`; with Photos access
it also sends a small copy of the newest photo of each linked person. Exact
full-name matches link by themselves; the rest are confirmed on Settings →
Photos in the CRM, where you can also say which face is you, for "photos
together". Code: `Sources/CRMMac/PhotosSync.swift` (handles both the macOS 13
and macOS 14+ column layouts; `--self-test` checks both on a made-up library)
and apps/web/src/server/model/photos.ts. Links and counts live in
`app_settings` (`photos.*`), pictures in `<data dir>/photos/`. No migration.

## How it fits together

| File               | What it does                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `App.swift`        | Menu bar item, windows, first-run welcome, `--self-test`.                                                                                                                                   |
| `Server.swift`     | Runs `migrate` then `next start` with the bundled Node; restarts on crash or hang; announces `crm.local`.                                                                                   |
| `LocalAPI.swift`   | Talks to the CRM's `/api/local/*` routes with a per-launch token (`CRM_LOCAL_TOKEN`). Anything without the token gets a 404.                                                                |
| `Sync.swift`       | Reads Apple Contacts and the Mac's calendars (with permission) and posts them to `/api/local/contacts/sync` and `calendar/sync`.                                                            |
| `SyncScreen.swift` | Contacts & Calendar: the on/off switches, calendars to read, last sync.                                                                                                                     |
| `Comms*.swift`     | Messages & Calls: reads Messages and the call history (Full Disk Access) for touches, Waiting on you and Text your CRM. See [docs/messages-and-calls.md](../../docs/messages-and-calls.md). |
| `Updater.swift`    | Checks GitHub releases, verifies the download, swaps the app, and rolls back the app and database if the new one isn't healthy.                                                             |
| `MacSystem.swift`  | Login item, staying awake, restart after power failure, System Settings links.                                                                                                              |
| `Screens.swift`    | Home, Phone & devices, Backups, Updates, Status.                                                                                                                                            |
| `Brand.swift`      | Name, slug and repo, read from Info.plist, which the build fills in from `packages/brand`.                                                                                                  |

The CRM knows it runs inside the app from `CRM_RUNTIME=mac-app`: the web
Settings pages then hand updates and restarts to the app (by writing
`<data>/run/update-request` and `<data>/run/restart`) instead of running
`crmctl`.

Data lives in the same folder as every other install,
`~/Library/Application Support/personal-crm/`. The app keeps its own files
(previous app versions for rollback) in
`~/Library/Application Support/personal-crm-mac/`.

The bundle id `com.personal-crm.mac` must never change: macOS ties the login
item, permissions and Full Disk Access to it.
