import { APP_VERSION } from '@crm/db';
import { BRAND } from '@crm/brand';
import { FIELD_KINDS } from '@crm/core/shared';
import { EVENT_TYPES } from './events';

/** OpenAPI 3.1 description of `/api/v1`, for n8n, Zapier, Postman and code generators. */
export function openApiSpec(origin: string) {
  const id = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
  const q = (name: string, description: string, type = 'string') => ({
    name,
    in: 'query',
    required: false,
    description,
    schema: { type },
  });
  const ok = (description: string) => ({
    description,
    content: { 'application/json': { schema: { type: 'object' } } },
  });
  const body = (properties: Record<string, unknown>, required: string[] = []) => ({
    required: true,
    content: { 'application/json': { schema: { type: 'object', properties, required } } },
  });
  const s = { type: 'string' };
  const fields = {
    type: 'object',
    description: 'Custom fields by name, e.g. { "Diet": "Vegan" }; null clears one.',
    additionalProperties: { type: ['string', 'number', 'boolean', 'null'] },
  };
  const errors = {
    '400': { description: 'Something in the request is wrong; `error` says what.' },
    '401': { description: 'Missing or wrong API key.' },
    '403': { description: 'A read-only key tried to change something.' },
    '404': { description: 'Not found.' },
  };
  const op = (summary: string, extra: Record<string, unknown> = {}) => ({
    summary,
    responses: { '200': ok(summary), ...errors },
    ...extra,
  });
  return {
    openapi: '3.1.0',
    info: {
      title: `${BRAND.name} API`,
      version: APP_VERSION,
      description:
        'Your personal CRM over HTTP. Make a key under Settings → Integrations and send it as `Authorization: Bearer crm_…`.',
    },
    servers: [{ url: `${origin}/api/v1` }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
    },
    paths: {
      '/me': { get: op('Check the key; returns its name and scope') },
      '/people': {
        get: op('List or search people', {
          parameters: [
            q('q', 'Search names, companies, notes'),
            q('tag', 'Tag name or id'),
            q('circle', 'Circle name or id'),
            q('due', '`due` (overdue) or `soon`'),
            q('updated_since', 'ISO time'),
            q('archived', '`true` to include archived people'),
            q('limit', '1–200, default 50', 'integer'),
            q('offset', 'For paging', 'integer'),
          ],
        }),
        post: op('Add someone (or fill in who you already have, by email, phone or link)', {
          requestBody: body({
            name: s,
            firstName: s,
            lastName: s,
            email: s,
            phone: s,
            company: s,
            title: s,
            link: { type: 'string', description: 'LinkedIn or website' },
            note: s,
            city: s,
            circle: s,
            fields,
            tags: { type: 'array', items: s },
          }),
        }),
      },
      '/people/lookup': {
        get: op('Find someone by email, phone, profile link or name', {
          parameters: [q('email', ''), q('phone', ''), q('link', ''), q('name', '')],
        }),
      },
      '/people/{id}': {
        get: op('One person with talking points, reminders, recent touches and notes', {
          parameters: [id],
        }),
        patch: op('Change someone', {
          parameters: [id],
          requestBody: body({
            firstName: s,
            lastName: s,
            nickname: s,
            summary: s,
            howWeMet: s,
            city: s,
            region: s,
            country: s,
            circle: s,
            starred: { type: 'boolean' },
            archived: { type: 'boolean' },
            cadenceDays: { type: ['integer', 'null'] },
            fields,
            addTags: { type: 'array', items: s },
            removeTags: { type: 'array', items: s },
          }),
        }),
        delete: op('Move someone to the trash', { parameters: [id] }),
      },
      '/people/{id}/notes': {
        get: op('Notes about someone', { parameters: [id] }),
        post: op('Write a note', {
          parameters: [id],
          requestBody: body({ body: s, pinned: { type: 'boolean' } }, ['body']),
        }),
      },
      '/people/{id}/touches': {
        get: op('Touches with someone', { parameters: [id] }),
        post: op('Log a touch (call, text, meet, video, email, social, other)', {
          parameters: [id],
          requestBody: body({ kind: s, note: s, occurredAt: s }),
        }),
      },
      '/people/{id}/reminders': {
        post: op('Add a reminder about someone', {
          parameters: [id],
          requestBody: body(
            {
              title: s,
              dueOn: { type: 'string', description: 'YYYY-MM-DD' },
              inDays: { type: 'integer' },
              repeat: { type: 'string', enum: ['none', 'weekly', 'monthly', 'yearly'] },
            },
            ['title'],
          ),
        }),
      },
      '/people/{id}/talking-points': {
        post: op('Add something to bring up next time', {
          parameters: [id],
          requestBody: body({ body: s }, ['body']),
        }),
      },
      '/people/{id}/tags': {
        post: op('Tag someone', {
          parameters: [id],
          requestBody: body({ tags: { type: 'array', items: s } }, ['tags']),
        }),
      },
      '/touches': {
        get: op('Recent touches', {
          parameters: [q('person', 'Person id'), q('since', 'ISO time'), q('limit', '', 'integer')],
        }),
        post: op('Log a touch with one or more people (ids, names, emails or phones)', {
          requestBody: body(
            { people: { type: 'array', items: s }, person: s, kind: s, note: s, occurredAt: s },
            [],
          ),
        }),
      },
      '/reminders': {
        get: op('Open reminders', {
          parameters: [
            q('due_by', 'YYYY-MM-DD'),
            q('person', 'Person id'),
            q('include_done', '`true`'),
          ],
        }),
        post: op('Add a reminder (person optional)', {
          requestBody: body({ title: s, person: s, dueOn: s, inDays: { type: 'integer' } }, [
            'title',
          ]),
        }),
      },
      '/reminders/{id}/complete': { post: op('Tick a reminder off', { parameters: [id] }) },
      '/today': { get: op('Who is due for a check-in and which reminders are due') },
      '/search': { get: op('Search everything', { parameters: [q('q', 'Words to find')] }) },
      '/tags': { get: op('All tags') },
      '/fields': {
        get: op('Custom fields'),
        post: op('Add a custom field', {
          requestBody: body(
            {
              name: s,
              kind: { type: 'string', enum: [...FIELD_KINDS] },
              options: { type: 'array', items: s, description: 'The choices, for `choice`' },
            },
            ['name'],
          ),
        }),
      },
      '/circles': { get: op('All circles') },
      '/events': {
        get: op('Changes since a cursor (or newest first with order=desc)', {
          parameters: [
            q('after', 'Return events after this seq', 'integer'),
            q('type', EVENT_TYPES.map((e) => e.type).join(', ')),
            q('order', '`desc` for newest first'),
            q('limit', '', 'integer'),
          ],
        }),
      },
      '/hooks': {
        get: op('Webhooks'),
        post: op('Subscribe a URL to events (REST hooks for Zapier and n8n)', {
          requestBody: body(
            {
              url: s,
              events: {
                type: 'array',
                items: { type: 'string', enum: EVENT_TYPES.map((e) => e.type) },
              },
            },
            ['url'],
          ),
        }),
      },
      '/hooks/{id}': { delete: op('Unsubscribe', { parameters: [id] }) },
    },
  };
}
