# The iPhone app

A native SwiftUI app (iOS 17+) for the CRM running on your own server. For
people: see [docs/guide/iphone.md](../../docs/guide/iphone.md).

- **Offline first.** The app downloads one snapshot of everyone
  (`GET /api/mobile/snapshot`) and works from it: lists, search, person pages,
  widgets and Siri never wait on the network. Writes go into a queue on the
  phone, show straight away, and are sent with a `clientId` that the server
  runs only once, so a retry after a dropped connection never logs a call
  twice.
- **Pairing.** Settings → iPhone in the web app makes a QR code holding
  `personalcrm://pair?server=…&token=crmd_…`. The server stores only the
  token's hash (app setting `mobile.devices`), and each phone can be signed
  out on its own.
- **Widgets.** "Due today" on the Home Screen (small, medium, large; the tick
  button logs a touch through `LogTouchIntent` without opening the app) and on
  the Lock Screen (circular, rectangular, inline).
- **Share extension.** Takes a contact card (vCard), a link or text and posts
  it to `POST /api/mobile/people`, which reuses the web app's capture code.
- **Siri.** App Intents in `Shared/Intents.swift`, phrases in
  `CRMShortcuts` (`App/Sources/PersonalCRMApp.swift`). Questions are answered
  by `Answerer` in CRMKit from the phone's copy.

## Layout

| Folder            | What                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `Packages/CRMKit` | Models, API client, the on-phone store and queue, Siri's answers. Foundation only; `swift test` runs on macOS and Linux.              |
| `App`             | The app: Today, People, person page, Ask, Settings, pairing.                                                                          |
| `Shared`          | Theme and App Intents, compiled into the app and the widgets.                                                                         |
| `Widgets`         | The widget extension.                                                                                                                 |
| `Share`           | The share extension.                                                                                                                  |
| `project.yml`     | [XcodeGen](https://github.com/yonaskolb/XcodeGen) spec. The `.xcodeproj`, Info.plists and entitlements are generated, not checked in. |

The server side is `apps/web/src/server/model/mobile.ts` (devices, snapshot,
run-once writes) and `apps/web/src/app/api/mobile/[...path]/route.ts`.

## Build and run

On a Mac with Xcode 16:

```bash
brew install xcodegen
cd apps/ios && xcodegen generate && open PersonalCRM.xcodeproj
```

Pick your team under Signing & Capabilities for the three targets (the app
group `group.com.personal-crm.ios` is shared by all three), then run on your
iPhone. To point a Simulator at a local server without scanning, launch with
`-CRMServer http://127.0.0.1:3100 -CRMToken crmd_…` (a token from Settings →
iPhone → Enter code).

Tests: `swift test --package-path apps/ios/Packages/CRMKit`. The fixture
`Tests/CRMKitTests/Fixtures/snapshot.json` is a real server snapshot;
`apps/web/test/mobile.test.ts` fails if the server's fields drift from it.

## CI

`.github/workflows/ios-app.yml`, on every pull request: CRMKit tests, a
Simulator build and an unsigned device build, then the app runs in the
Simulator against a real server with sample people and the job saves
screenshots (artifact **iphone-screenshots**) and checks the app paired and
synced.

## TestFlight

The **Upload to TestFlight** job runs when you start the workflow by hand
with "Upload a build to TestFlight" ticked, or push a tag like `ios-v0.1.0`.
It needs a paid Apple Developer account and, once:

1. In [App Store Connect](https://appstoreconnect.apple.com), **Apps → + →
   New App**: platform iOS, name "Personal CRM", bundle ID
   `com.personal-crm.ios` (register it under Certificates, Identifiers &
   Profiles → Identifiers first if it isn't offered, with the App Groups
   capability and the group `group.com.personal-crm.ios`; also register
   `com.personal-crm.ios.widgets` and `com.personal-crm.ios.share` with the
   same group).
2. **Users and Access → Integrations → App Store Connect API → +**: a key
   with the **App Manager** role. Download the `.p8` file.
3. In the GitHub repository, **Settings → Secrets and variables → Actions**,
   add:
   - `APP_STORE_CONNECT_KEY_ID`: the key's ID
   - `APP_STORE_CONNECT_ISSUER_ID`: the Issuer ID shown above the keys
   - `APP_STORE_CONNECT_KEY`: the whole contents of the `.p8` file
   - `APPLE_TEAM_ID`: your Team ID (Membership details on
     developer.apple.com)

Builds then appear in TestFlight after Apple's processing (about 10 to 30
minutes). Add yourself as an internal tester to install it.
