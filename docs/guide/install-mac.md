# Install it on a Mac

The CRM runs on a Mac you leave on (a Mac mini is ideal) and you use it from a
browser on that Mac, your laptop and your phone. Everything stays on the Mac:
there is no account to make with anyone, and nothing is sent anywhere unless
you turn it on.

## 1. Download

From the [latest release](https://github.com/byw1/personal-crm/releases/latest),
download the disk image for your Mac:

- **`personal-crm-mac-apple-silicon.dmg`** for a Mac with an M-series chip
  (Apple menu → About This Mac says "Chip: Apple M…").
- **`personal-crm-mac-intel.dmg`** for an older Intel Mac.

Open it and drag the app to **Applications**. Node.js and the CRM are inside
the app; there is nothing else to install.

## 2. Open it the first time

Until the app is signed with an Apple Developer ID, macOS blocks the first
launch:

- **macOS 14 and earlier:** in Applications, right-click the app, choose
  **Open**, then **Open** again.
- **macOS 15 and later:** open it once (macOS refuses), then go to
  **System Settings → Privacy & Security**, scroll down and press
  **Open Anyway**.

After that it opens normally, and updates don't ask again.

## 3. The welcome

A short welcome asks three things. You can change all of them later in the
app's window.

1. **Where to keep backups.** An external drive or iCloud Drive keeps a copy
   off the Mac's own disk. The default folder is fine to start with.
2. **Keep it running.** Start at login, keep the Mac awake, and start again
   after a power cut (that one asks for your Mac password once). On a Mac mini
   with no one logged in, also turn on automatic login in System Settings →
   Users & Groups; the welcome links there.
3. **Your phone.** A QR code to open the CRM on your phone, and a button to
   turn on https with Tailscale if it's installed. See [Your iPhone](iphone.md).

Then the app lives in the **menu bar**. The menu shows whether the CRM is
running, the last backup and your phone address, and opens the CRM in your
browser. It restarts the CRM if it ever stops.

## 4. Create your account

The first time you open the CRM in a browser it asks for your name, email and
a password. That's the only account; it's yours. After signing in on a Mac or
iPhone with Touch ID or Face ID, it offers to add a passkey so next time is
one touch (the password keeps working too).

Next: [First steps](first-steps.md).

## Updates

The app checks for new versions and shows **Update** in its window (and in the
CRM under Settings → Updates). Updating copies your database first, installs
the new version and checks it started. If it didn't, it puts the old version
and the database copy back by itself.

**All versions**, in the same place, lists every version and what changed. You
can go back to an older one and keep your people, notes and history; it tells
you first if anything the newer version added would go.

## Prefer no app?

There's a command-line install that runs the CRM as a background service
from boot, and Docker for any other machine. Both are in
[Running on a Mac mini](../mac-mini.md) and the main [README](../../README.md).
