# API, MCP server, webhooks and the browser extension

Everything here uses **API keys** from Settings → Integrations
(`/settings/integrations`). Make one per app; a key is shown once, stored
only as a SHA-256, and can be read-only or read-and-change. A key stops
working after the time you pick (90 days unless you choose otherwise) and then
answers 401 saying it has expired; **Renew** brings the same key back.

People marked **private** are hidden from every key, along with the touches,
notes, reminders and events that involve them. See docs/security.md.

Code: `apps/web/src/server/platform/` (`ops.ts` is the shared set of
actions; `api.ts` the REST router; `mcp.ts` the MCP server; `webhooks.ts`,
`rules.ts`, `runner.ts`, `events.ts`, `keys.ts`). Routes:
`app/api/v1/[[...path]]`, `app/api/mcp`, `app/api/extension`.

## REST API

Base `https://<your CRM>/api/v1`, JSON in and out, key as
`Authorization: Bearer crm_…` (or `X-API-Key`). The full description is
`GET /api/v1/openapi.json` (no key needed), which n8n, Postman and code
generators read.

| Call                                                                                | What                                                                                                                                                            |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me`                                                                           | Check a key                                                                                                                                                     |
| `GET /people?q=&tag=&circle=&due=due\|soon&updated_since=&limit=&offset=`           | List or search                                                                                                                                                  |
| `POST /people`                                                                      | Add (name, email, phone, company, title, link, note, city, circle, tags). Same email, phone or link fills in the person you have (200) instead of copying (201) |
| `GET /people/lookup?email=&phone=&link=&name=`                                      | Match by detail; a name alone only offers `candidates`                                                                                                          |
| `GET /people/{id}`                                                                  | Person with talking points, reminders, recent touches and notes                                                                                                 |
| `PATCH /people/{id}`                                                                | Fields, `circle`, `starred`, `archived`, `cadenceDays`, `addTags`, `removeTags`, `addEmail`, `addPhone`, `addLink`                                              |
| `DELETE /people/{id}`                                                               | To the trash                                                                                                                                                    |
| `POST /people/{id}/notes` · `/touches` · `/reminders` · `/talking-points` · `/tags` | Add one                                                                                                                                                         |
| `GET/POST /touches`                                                                 | `people` may be ids, names, emails or phones                                                                                                                    |
| `GET/POST /reminders`, `POST /reminders/{id}/complete`                              |                                                                                                                                                                 |
| `GET/POST /fields`                                                                  | Custom fields (name, kind, options). Set values with `fields: { "Diet": "Vegan" }` on a person; null clears one                                                 |
| `GET /today` · `/search?q=` · `/tags` · `/circles` · `/event-types`                 |                                                                                                                                                                 |
| `GET /events?after=<seq>` (or `?order=desc`)                                        | Changes, for polling                                                                                                                                            |
| `GET/POST /hooks`, `DELETE /hooks/{id}`                                             | REST-hook subscriptions (Zapier, n8n)                                                                                                                           |

Errors are `{ "error": "a sentence" }` with 400, 401, 403 (read-only key),
404, 409 (a name matched several people; `candidates` lists them) or 429
(too many wrong keys: 10 per 15 minutes per address, 50 an hour overall).

## MCP

`POST /api/mcp`, Streamable HTTP without sessions or SSE (each request gets
a JSON answer). Sign in with a key, or with one-click connect (OAuth), which is
what Claude uses; see [claude.md](claude.md).

- **Look up:** `search_people`, `get_person`, `whats_due`, `list_reminders`,
  `recent_touches`, `recent_notes`, `search_notes`, `list_tags_and_circles`,
  `list_custom_fields`,
  `get_week_plan`, `list_text_drafts`, `list_open_loops`, `waiting_on_you`,
  `upcoming_dates`, `meetings_to_debrief`, `follow_ups_due`,
  `find_things_to_tidy`.
- **Change** (needs a key or connection that may change things): `add_person`,
  `add_custom_field`,
  `update_person`, `log_touch`, `add_note`, `add_reminder`,
  `complete_reminder`, `add_talking_point`, `update_week_plan`,
  `approve_week_plan`, `save_text_draft`, `discard_text_draft`,
  `add_open_loop`, `close_open_loop`, `scan_open_loops`, `merge_people`,
  `not_duplicates`, `change_many`.

People can be named by id, full name, email or phone. No tool sends a text.
The ready-made questions are MCP prompts.

## Events and webhooks

Database triggers (migration `0009_platform`) write to `events` for:
`person.created`, `person.deleted`, `person.restored`, `touch.logged` (one
per person), `note.created`, `tag.added`, `reminder.created`,
`reminder.completed`. So every path is caught: pages, API, imports, the Mac
app. Events are only recorded while something listens (a live key, an
enabled webhook or rule) and kept 30 days.

The runner (`runner.ts`, every 3 s, `CRM_RULES=0` turns it off) runs rules,
then queues a delivery per matching webhook with the event as JSON (the
person, and the touch, note, reminder or tag). Each POST carries
`CRM-Signature: t=<unix>,v1=<hex HMAC-SHA256("<t>.<body>", secret)>`,
`X-CRM-Event` and `X-CRM-Delivery`. Retries after 1 m, 5 m, 30 m, 2 h, 12 h;
20 failures in a row turn a hook off; a 410 from an API-made hook deletes it.

## Browser extension

`apps/extension`, plain MV3 JavaScript, no build. Downloaded as a zip from
Settings → Integrations; the app serves it from
`server/platform/extension-files.ts`, generated by
`node scripts/extension-bundle.mjs` (a test fails if it's stale). It asks
for permission only for the CRM address, reads a page only on click
(`activeTab`), and never builds DOM from HTML strings.
