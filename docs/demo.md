# The public demo

The ordinary app, with one difference: every visitor gets their own copy with
ten sample people, and it's deleted when they're done. No account, nothing to
install.

```bash
pnpm build && pnpm demo          # http://localhost:3100
docker run -p 3100:3100 -e CRM_DEMO=1 ghcr.io/byw1/personal-crm
```

## Hosting it

Anything that runs a Docker image will do. Use the normal image, set
`CRM_DEMO=1`, and send web traffic to port 3100 (or set `PORT`). It needs
**no disk** and no other settings. Give it 1 GB of memory. Run exactly **one**
copy: a visitor's data lives in that process, so a second copy wouldn't know
them. A restart ends every demo in progress, which is harmless.

| Variable       | Default | What                  |
| -------------- | ------- | --------------------- |
| `CRM_DEMO`     |         | `1` turns the demo on |
| `CRM_DEMO_MAX` | 100     | Visitors at once      |
| `PORT`         | 3100    | Where it listens      |

Put it behind https. The proxy must set `X-Real-IP` or append to
`X-Forwarded-For`, which the limits below count by.

**Never set `CRM_DEMO` on your own CRM.** It wouldn't harm your data (the demo
never opens a database file), but you'd see the demo instead.

## How it works

`apps/web/demo/server.mjs` starts Next.js behind a small gate. **Open the
demo** makes an in-memory SQLite database (`DemoSandboxes`,
`packages/db/src/demo.ts`), fills it with the sample people and remembers it in
a cookie. Each later request runs inside `runWithDb(sandbox.db, …)`, and
`getDb()` answers with that database, so no page or action had to change.

A demo ends after an hour unused or four hours in all. When it's full, the one
left alone longest ends, but never one used in the last five minutes.

## What keeps it safe to leave open

- **Nothing out.** Every outgoing connection fails, so nobody can use it to
  send mail or reach other machines.
- **Nothing kept.** No database files, backups or service worker. Node's
  permission model refuses writing files, reading outside the app and starting
  programs.
- **Switched off:** settings about the machine or outside accounts, and the
  API, MCP and Mac/iPhone routes. The list is `demoRoute()`. **A new settings
  page or browser-facing API route that touches either belongs on it.**
- **Limits:** 1 MB per request, 8 MB per visitor, 600 requests a minute and 10
  new demos per 10 minutes from one address.

State kept in a module or on `globalThis` is shared by all visitors. Keep
anything personal in the database.
