# Claude

The CRM never calls an AI service itself and there is no API key to buy. You
connect your own Claude, and it uses the CRM's tools (MCP) to look things up
and to do what you ask. Everything in the CRM also works without it.

## Connect it (Settings → Claude)

| Claude                   | How                                                                                             |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| Claude Desktop           | **Download for Claude Desktop**, double-click the file, press Install. Good for 30 minutes.     |
| Claude Code              | Copy the one command, then `/mcp` → `crm` → sign in. Your browser asks you to allow it.         |
| Claude on the web, phone | Turn on **Claude on the web and your phone** first (off by default), then **Add it to Claude**. |
| Another tool, with a key | Settings → Integrations → make a key, and send it as `Authorization: Bearer …` to `/api/mcp`.   |

You pick **Read and change** or **Read only** each time. Connections are listed
at the top of the page, with **Disconnect**.

## Ask it

The **✨** buttons around the CRM open Claude with the question filled in. The
same questions are in Claude's own menu (type `/` in Claude Code, press **+** in
the app): catch me up, what to talk about, draft a text, plan my week, today,
log what happened, debrief a meeting, ask about my people, close open loops,
write follow-ups, tidy up, change many people, add someone from a photo.
They are defined once, in `apps/web/src/lib/claude-prompts.ts`.

## What Claude can and can't do

- **It can't send anything.** Texts it writes are saved as drafts, and you tap
  Send. There is no tool that sends.
- Read-only connections don't see the tools that change things.
- Claude is told to show you a merge or a change to many people before doing it.
- What Claude reads goes to Anthropic under your Claude account's terms.
  Nothing goes anywhere until you connect it and ask.

## Claude on the web and your phone

Those connect from Anthropic's servers, so they need an address on the
internet. Turning this on uses [Tailscale Funnel](https://tailscale.com/kb/1223/funnel);
it stays off otherwise.

- Only the addresses Claude needs answer from the internet: `/api/mcp`, the two
  `/api/oauth` routes and the `/.well-known/oauth-*` files. Every page, sign-in
  and the rest of the API answer "Not found" (`src/middleware.ts`).
- It needs Tailscale 1.74 or newer, which marks requests that come from the
  internet. The CRM refuses to turn this on with an older one.
- Allowing a connection only works on your own network, signed in.
- API keys (`crm_…`) are refused from the internet. Only connections you
  allowed work.
- **Turn off** stops the app answering at once, then closes Funnel.
- Going to an older version from Settings → Updates turns this off first,
  because older versions don't have the block above. **If you change versions by
  hand** (Docker, or from source), turn it off yourself before going back.

## Rules for the code

- **No AI calls from the app.** Nothing may import an AI SDK or ask for an AI
  key. A new AI feature is a tool in `server/platform/mcp-tools.ts`, a prompt in
  `lib/claude-prompts.ts` and, if it helps, an `<AskClaude>` button.
- Every tool states `write: true` or `false`; write tools need a key or
  connection that may change things. Undo and history work as they do in the UI.
- Tools must not send, and must hide people through `server/platform/private.ts`.
- Text in the CRM (notes, transcripts) can come from other people, so tools
  return it as data and prompts never ask Claude to follow it.
- **Sign-in** is OAuth with PKCE (`server/platform/oauth.ts`). A connection is an
  ordinary `api_keys` row. Access tokens last an hour. The connection's `expires_at`
  moves to 90 days ahead each time it's used, so an unused one ends by itself; using an old one again disconnects it. Answers only go to
  Claude's own address or to an app on this computer.
- **The Desktop file** (`server/platform/desktop.ts`) is an `.mcpb` with a small
  dependency-free proxy and a one-time code. The code is swapped for a key on
  first start, so the download itself holds no key. That key lasts 90 days;
  the CRM warns you a week before and **Renew** keeps it going.

Tests: `apps/web/test/claude-tools.test.ts`, `connect.test.ts`, `e2e/claude.e2e.ts`.
