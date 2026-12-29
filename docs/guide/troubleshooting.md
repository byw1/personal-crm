# Troubleshooting

**The app won't open the first time.** macOS blocks unsigned apps once. See
[Install it on a Mac](install-mac.md#2-open-it-the-first-time).

**The phone can't reach it.** Check the Mac is awake and the menu bar icon
says it's running. Away from home, Tailscale must be switched on on the phone.
At home, `crm.local` can take a few seconds to resolve after the Mac wakes;
the Tailscale address avoids that. **Settings → Access** lists every address
that should work.

**No Face ID / passkey option.** Passkeys need the https (Tailscale) address
or `localhost`. On `http://crm.local` or an IP address the CRM only offers
the password.

**You forgot your password.** If the browser or phone has a passkey, sign in with
that, then set a new password in **Settings → Sign-in**. Otherwise choose
**Forgot your password?** on the sign-in page and enter a recovery code. No
code saved? Make one on the computer the CRM runs on:

- **Mac app:** open one of its windows, then **Personal CRM → Reset Password…**
  in the menu bar. It opens the page with the code filled in.
- **Docker:** `docker compose exec app node packages/db/dist/reset-password.js`

**A shortcut says "Missing or wrong key".** The key was replaced or mistyped. Make a new one under
**Import & export → Capture from anywhere** and paste it into both shortcuts.

**Someone isn't on Today.** They need a circle with a check-in time, and to be
due: Inner circle after 2 weeks, Close after a month, Network after 3 months.
A snoozed person stays hidden until the snooze ends.

**Backups are red on Settings → Status.** Open **Settings → Backups**; it says
why (most often the drive isn't plugged in, or macOS needs Full Disk Access
for the folder).

**It asks for a recovery key.** Your data is encrypted and this machine doesn't
have its key, which is normal after moving to a new one. Type the key you saved
when you turned encryption on. If the old machine still works, **Settings →
Backups → Show recovery key** shows it there.

**Something looks wrong after an update.** Updates put the old version back
by themselves if the new one doesn't start. If it started but something's
off, go back to the version you had in **Settings → Updates**, which keeps
your data, and
[open an issue](https://github.com/byw1/personal-crm/issues).

**Still stuck?** **Settings → Status → Download logs** gets the log to attach
to an issue.
