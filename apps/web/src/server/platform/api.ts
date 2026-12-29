import { APP_VERSION, type Database } from '@crm/db';
import { BRAND } from '@crm/brand';
import { InputError } from '../model/mutations';
import {
  circlesJson,
  fieldsJson,
  listPeopleJson,
  notesJson,
  remindersJson,
  tagsJson,
  touchesJson,
} from './data';
import { eventJson, eventsAfter, EVENT_TYPES, latestEventSeq } from './events';
import type { KeyScope } from './keys';
import * as ops from './ops';
import { isVisibleEvent } from './private';
import { createWebhook, deleteWebhook, listWebhooks } from './webhooks';
import { and, desc, events, lte } from '@crm/db';

/**
 * The public REST API, `/api/v1/…` (docs/api.md). Every call needs an API
 * key from Settings → Integrations, as `Authorization: Bearer crm_…`. Read
 * keys can only GET.
 */

export interface ApiRequest {
  method: string;
  path: string[];
  query: URLSearchParams;
  body: Record<string, unknown>;
  origin: string;
  key: { id: string; name: string; scope: KeyScope };
}

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
export const apiError = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  json({ error, ...extra }, status);

const num = (v: string | null, fallback: number) => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isFinite(n) ? n : fallback;
};
const date = (v: string | null) => {
  if (!v) return undefined;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new InputError(`“${v}” isn’t a date.`);
  return d;
};

type Handler = (db: Database, req: ApiRequest, params: string[]) => Response;

interface Route {
  method: string;
  pattern: string[];
  write?: boolean;
  run: Handler;
}

const routes: Route[] = [
  {
    method: 'GET',
    pattern: [],
    run: (_db, req) =>
      json({
        name: BRAND.name,
        version: APP_VERSION,
        docs: `${req.origin}/help/api`,
        openapi: `${req.origin}/api/v1/openapi.json`,
      }),
  },
  {
    method: 'GET',
    pattern: ['me'],
    run: (_db, req) =>
      json({
        ok: true,
        app: BRAND.name,
        version: APP_VERSION,
        key: { name: req.key.name, scope: req.key.scope },
      }),
  },
  {
    method: 'GET',
    pattern: ['people'],
    run: (db, { query }) => {
      const due = query.get('due');
      return json(
        listPeopleJson(db, {
          q: query.get('q') ?? undefined,
          tag: query.get('tag') ?? undefined,
          circle: query.get('circle') ?? undefined,
          due: due === 'due' || due === 'soon' ? due : undefined,
          updatedSince: date(query.get('updated_since')),
          includeArchived: query.get('archived') === 'true',
          limit: num(query.get('limit'), 50),
          offset: num(query.get('offset'), 0),
        }),
      );
    },
  },
  {
    method: 'POST',
    pattern: ['people'],
    write: true,
    run: (db, { body }) => {
      const res = ops.addPerson(db, body);
      return json(
        { ...ops.personDetail(db, res.id), created: res.created },
        res.created ? 201 : 200,
      );
    },
  },
  {
    method: 'GET',
    pattern: ['people', 'lookup'],
    run: (db, { query }) => json(ops.lookup(db, Object.fromEntries(query))),
  },
  {
    method: 'GET',
    pattern: ['people', ':id'],
    run: (db, _req, [id]) => json(ops.personDetail(db, id!)),
  },
  {
    method: 'PATCH',
    pattern: ['people', ':id'],
    write: true,
    run: (db, { body }, [id]) => {
      ops.editPerson(db, id!, body);
      return json(ops.personDetail(db, id!));
    },
  },
  {
    method: 'DELETE',
    pattern: ['people', ':id'],
    write: true,
    run: (db, _req, [id]) => {
      ops.trashPerson(db, id!);
      return json({ ok: true, message: 'Moved to the trash. Restore it from Trash in the app.' });
    },
  },
  {
    method: 'POST',
    pattern: ['people', ':id', 'notes'],
    write: true,
    run: (db, { body }, [id]) => {
      const noteId = ops.addNote(db, id!, body);
      return json(notesJson(db, { ids: [noteId] })[0], 201);
    },
  },
  {
    method: 'GET',
    pattern: ['people', ':id', 'notes'],
    run: (db, { query }, [id]) =>
      json({ notes: notesJson(db, { personId: id, limit: num(query.get('limit'), 50) }) }),
  },
  {
    method: 'POST',
    pattern: ['people', ':id', 'touches'],
    write: true,
    run: (db, { body }, [id]) => {
      const touchId = ops.logTouch(db, [id!], body);
      return json(touchesJson(db, { ids: [touchId] })[0], 201);
    },
  },
  {
    method: 'GET',
    pattern: ['people', ':id', 'touches'],
    run: (db, { query }, [id]) =>
      json({ touches: touchesJson(db, { personId: id, limit: num(query.get('limit'), 50) }) }),
  },
  {
    method: 'POST',
    pattern: ['people', ':id', 'reminders'],
    write: true,
    run: (db, { body }, [id]) => {
      const rid = ops.addReminder(db, id!, body);
      return json(remindersJson(db, { ids: [rid] })[0], 201);
    },
  },
  {
    method: 'POST',
    pattern: ['people', ':id', 'talking-points'],
    write: true,
    run: (db, { body }, [id]) => json({ id: ops.addTalkingPoint(db, id!, body) }, 201),
  },
  {
    method: 'POST',
    pattern: ['people', ':id', 'tags'],
    write: true,
    run: (db, { body }, [id]) => {
      ops.editPerson(db, id!, { addTags: body.tags ?? body.tag });
      return json(ops.personDetail(db, id!));
    },
  },
  {
    method: 'GET',
    pattern: ['touches'],
    run: (db, { query }) =>
      json({
        touches: touchesJson(db, {
          personId: query.get('person') ?? undefined,
          since: date(query.get('since')),
          limit: num(query.get('limit'), 50),
        }),
      }),
  },
  {
    method: 'POST',
    pattern: ['touches'],
    write: true,
    run: (db, { body }) => {
      const who = Array.isArray(body.people)
        ? body.people
        : [body.person ?? body.who ?? body.personId].filter((x) => x != null);
      const ids = who.map((w) => ops.whoIs(db, ops.str(w)));
      const touchId = ops.logTouch(db, ids, body);
      return json(touchesJson(db, { ids: [touchId] })[0], 201);
    },
  },
  {
    method: 'GET',
    pattern: ['reminders'],
    run: (db, { query }) =>
      json({
        reminders: remindersJson(db, {
          personId: query.get('person') ?? undefined,
          dueBy: query.get('due_by') ?? undefined,
          open: query.get('include_done') !== 'true',
          limit: num(query.get('limit'), 100),
        }),
      }),
  },
  {
    method: 'POST',
    pattern: ['reminders'],
    write: true,
    run: (db, { body }) => {
      const who = ops.str(body.person ?? body.personId ?? body.who);
      const rid = ops.addReminder(db, who ? ops.whoIs(db, who) : null, body);
      return json(remindersJson(db, { ids: [rid] })[0], 201);
    },
  },
  {
    method: 'POST',
    pattern: ['reminders', ':id', 'complete'],
    write: true,
    run: (db, _req, [id]) => json({ ok: true, ...ops.completeReminder(db, id!) }),
  },
  { method: 'GET', pattern: ['today'], run: (db) => json(ops.today(db)) },
  {
    method: 'GET',
    pattern: ['search'],
    run: (db, { query }) =>
      json({ results: ops.search(db, query.get('q') ?? '', num(query.get('limit'), 20)) }),
  },
  { method: 'GET', pattern: ['tags'], run: (db) => json({ tags: tagsJson(db) }) },
  { method: 'GET', pattern: ['fields'], run: (db) => json({ fields: fieldsJson(db) }) },
  {
    method: 'POST',
    pattern: ['fields'],
    write: true,
    run: (db, { body }) => {
      const id = ops.addField(db, body);
      return json(
        fieldsJson(db).find((f) => f.id === id),
        201,
      );
    },
  },
  { method: 'GET', pattern: ['circles'], run: (db) => json({ circles: circlesJson(db) }) },
  {
    method: 'GET',
    pattern: ['events'],
    run: (db, { query }) => {
      const limit = Math.min(Math.max(num(query.get('limit'), 50), 1), 200);
      const type = query.get('type');
      // `order=desc` (newest first) suits Zapier's polling triggers.
      if (query.get('order') === 'desc') {
        const conds: ReturnType<typeof lte>[] = [];
        const before = query.get('before');
        if (before) conds.push(lte(events.seq, num(before, 0)));
        const rows = db
          .select()
          .from(events)
          .where(conds.length ? and(...conds) : undefined)
          .orderBy(desc(events.seq))
          .limit(limit * 4)
          .all()
          .filter((e) => (!type || e.type === type) && isVisibleEvent(db, e))
          .slice(0, limit);
        return json({ events: rows.map((e) => eventJson(db, e)) });
      }
      const after = num(query.get('after'), 0);
      const read = eventsAfter(db, after, limit * 4);
      const rows = read
        .filter((e) => (!type || e.type === type) && isVisibleEvent(db, e))
        .slice(0, limit);
      // Carry on after the last one read, not the last one sent: a long run of
      // events left out would otherwise come back forever.
      const last = rows.length === limit ? rows[rows.length - 1] : read[read.length - 1];
      const next = last ? last.seq : Math.max(after, 0);
      return json({
        events: rows.map((e) => eventJson(db, e)),
        next,
        latest: latestEventSeq(db),
      });
    },
  },
  {
    method: 'GET',
    pattern: ['event-types'],
    run: () => json({ eventTypes: EVENT_TYPES }),
  },
  {
    method: 'GET',
    pattern: ['hooks'],
    run: (db) =>
      json({
        hooks: listWebhooks(db).map((h) => ({
          id: h.id,
          url: h.url,
          events: h.eventTypes,
          enabled: h.enabled,
        })),
      }),
  },
  {
    method: 'POST',
    pattern: ['hooks'],
    write: true,
    run: (db, { body, key }) => {
      const types = Array.isArray(body.events)
        ? body.events.map(ops.str)
        : [ops.str(body.event)].filter(Boolean);
      const res = createWebhook(db, {
        url: ops.str(body.url ?? body.target_url ?? body.hookUrl),
        eventTypes: types,
        description: ops.str(body.description) || `Added with the key “${key.name}”`,
        createdBy: 'api',
      });
      return json({ id: res.id, secret: res.secret }, 201);
    },
  },
  {
    method: 'DELETE',
    pattern: ['hooks', ':id'],
    write: true,
    run: (db, _req, [id]) => {
      deleteWebhook(db, id!);
      return json({ ok: true });
    },
  },
];

function match(pattern: string[], path: string[]): string[] | null {
  if (pattern.length !== path.length) return null;
  const params: string[] = [];
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i]!.startsWith(':')) params.push(path[i]!);
    else if (pattern[i] !== path[i]) return null;
  }
  return params;
}

export function handleApi(db: Database, req: ApiRequest): Response {
  const candidates = routes
    .map((r) => ({ r, params: match(r.pattern, req.path) }))
    .filter((x) => x.params);
  // Fixed segments win over :id (people/lookup before people/:id).
  candidates.sort(
    (a, b) =>
      a.r.pattern.filter((p) => p.startsWith(':')).length -
      b.r.pattern.filter((p) => p.startsWith(':')).length,
  );
  if (!candidates.length) return apiError(404, 'No such endpoint. See /api/v1/openapi.json.');
  const hit = candidates.find((x) => x.r.method === req.method);
  if (!hit) {
    const allow = [...new Set(candidates.map((x) => x.r.method))].join(', ');
    return apiError(405, `Use ${allow} here.`);
  }
  if (hit.r.write && req.key.scope !== 'write') {
    return apiError(403, 'This key can only read. Make a key with write access to change things.');
  }
  try {
    return hit.r.run(db, req, hit.params!);
  } catch (err) {
    if (err instanceof ops.NotFound) return apiError(404, err.message);
    if (err instanceof ops.Ambiguous) {
      return apiError(409, err.message, { candidates: err.candidates });
    }
    if (err instanceof InputError) return apiError(400, err.message);
    throw err;
  }
}
