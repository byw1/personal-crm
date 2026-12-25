# Passkeys (Face ID / Touch ID)

Sign in with Face ID, Touch ID or any passkey instead of the password. The
password always keeps working.

## Where they work

A passkey is bound to the host name it was made on (the WebAuthn "RP ID").
The CRM uses the host name of each request, so it works under every name the
Mac mini answers to, with one passkey per name:

| Address                                | Passkeys                       |
| -------------------------------------- | ------------------------------ |
| `https://mini.<tailnet>.ts.net`        | Yes (`tailscale serve`)        |
| `http://localhost:3100` on the Mac     | Yes                            |
| `https://crm.example.com` (own domain) | Yes                            |
| `http://mac-mini.local:3100` (LAN)     | No: browsers require https     |
| `http://192.168.x.x:3100`, `100.x.x.x` | No: IP addresses can't be used |

Where they can't work, the sign-in page shows the password form alone and
Settings → Sign-in says why. To use Face ID on the phone, open the Tailscale https
address, which works both at home and away.

The scheme comes from `X-Forwarded-Proto` (or `APP_URL`). If a proxy passes
the `Host` but not the scheme, the server expects https and the page itself
checks `isSecureContext` before offering passkeys.

## Remembered devices

Ticking "Remember this device" (the default, and what passkey sign-ins use)
keeps a browser signed in until 90 days after it was last used. Unticked, the
sign-in ends when the browser closes. Security → Signed-in devices lists each
browser and can sign any of them out.

## Flow

- After a password sign-in on a device with Face ID / Touch ID, and no passkey
  for this address yet, `/passkey-setup` offers to make one ("Not now" hides
  it on that browser for 90 days).
- `/login` shows "Sign in with Face ID / Touch ID" and also offers the passkey
  from the email field's autofill.
- Code: `packages/core/src/webauthn.ts` (RP ID and origin rules),
  `apps/web/src/server/passkey-actions.ts` (WebAuthn via `@simplewebauthn`),
  `apps/web/src/server/model/{passkeys,sessions}.ts`.
