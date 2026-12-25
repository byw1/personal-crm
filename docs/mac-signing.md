# Signing the Mac app

Until the app is signed with an Apple Developer ID, macOS blocks its first
launch and people have to allow it in System Settings. With the five secrets
below on the GitHub repository, every release is signed, checked by Apple
("notarized") and opens with a normal double-click. Nothing in the code has to
change.

You need a paid membership of the
[Apple Developer Program](https://developer.apple.com/programs/enroll/), and
you must be its **Account Holder**: Apple lets nobody else make this
certificate. The same membership covers the iPhone app.

## Once: about 15 minutes, on any Mac

**1. The certificate**

```bash
apps/mac/scripts/signing.sh request
```

makes a private key and a request file, and opens the folder they're in. On
[Apple's certificate page](https://developer.apple.com/account/resources/certificates/add)
pick **Developer ID Application**, choose **G2 Sub-CA** if it asks for an
intermediary (the older one stops working on 1 February 2027), upload
`request.certSigningRequest` and download the certificate. Then:

```bash
apps/mac/scripts/signing.sh finish ~/Downloads/developerID_application.cer
```

It checks you picked the right type, and saves `MAC_CERT_P12` and
`MAC_CERT_PASSWORD` on GitHub if you have the `gh` command. If not, it says
which two values to paste.

**2. The key for notarizing**

In App Store Connect, under
[Users and Access → Integrations](https://appstoreconnect.apple.com/access/integrations/api),
make a **Team key** (individual keys can't notarize) with the **App Manager**
role, and add these repository secrets. The iPhone app's TestFlight upload uses
the same three, so if they're there already, skip this.

| Secret                        | What                               |
| ----------------------------- | ---------------------------------- |
| `APP_STORE_CONNECT_KEY_ID`    | The key's ID                       |
| `APP_STORE_CONNECT_ISSUER_ID` | The Issuer ID above the list       |
| `APP_STORE_CONNECT_KEY`       | Everything in the downloaded `.p8` |

**3. Check it**

On GitHub: **Actions → Check Mac signing → Run workflow**. It signs and
notarizes a tiny program and says what's wrong if anything is. When it's
green, the next release is signed. A new Apple account can take a few days
before notarizing works; the check then fails with "Team is not yet configured
for notarization", and Apple's developer support turns it on.

## After the first signed release

- Take the "Open it the first time" steps out of
  [the install guide](guide/install-mac.md) and [mac-mini.md](mac-mini.md).
- People updating from an unsigned version may be asked once more for Contacts,
  Calendar and Full Disk Access: macOS ties those to the signature. It doesn't
  happen again.
- A signed app only updates itself to versions signed by the same team. Going
  back to one from before signing means downloading it by hand; the app says so.
- The check prints when the certificate ends. Renew it with the same two
  commands. Versions already released keep working.

## How the build does it

Only `v*` tags are signed. `mac-app.yml` runs `signing.sh import`, then
`build.sh` signs every program inside the app, the app and the disk image, has
Apple notarize it, attaches the answer and asks Gatekeeper what a person's Mac
would say. If any of that fails the release stays a draft.
