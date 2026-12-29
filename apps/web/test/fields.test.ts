import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createDb,
  customValues,
  eq,
  openSqlite,
  people,
  upgradeOpen,
  type Database,
} from '@crm/db';
import { parseCsv } from '@crm/core/shared';

vi.mock('server-only', () => ({}));
let db: Database;
vi.mock('../src/server/db', () => ({ db: () => db }));

const m = await import('../src/server/model/mutations');
const f = await import('../src/server/model/fields');
const trash = await import('../src/server/model/trash');
const { exportCsv, exportJson } = await import('../src/server/model/export');
const { handleApi } = await import('../src/server/platform/api');
const { handleMcpBody } = await import('../src/server/platform/mcp');

const migrationsFolder = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../packages/db/migrations',
);

beforeEach(async () => {
  const sqlite = openSqlite(':memory:');
  await upgradeOpen(sqlite, { migrationsFolder, log: () => {} });
  db = createDb(sqlite);
});

const valueOf = (personId: string, name: string) =>
  f.fieldsForPerson(db, personId).find((x) => x.name === name)?.value;

describe('defining fields', () => {
  it('keeps names unique in any case and needs choices for a list', () => {
    f.createField(db, { name: 'Diet' });
    expect(() => f.createField(db, { name: ' diet ' })).toThrow('already have');
    expect(() => f.createField(db, { name: '' })).toThrow('Name the field');
    expect(() => f.createField(db, { name: 'Size', kind: 'choice' })).toThrow('choice');
    expect(() => f.createField(db, { name: 'Size', kind: 'blob' })).toThrow('kind');
  });

  it('moves up and down', () => {
    const ids = ['A', 'B', 'C'].map((name) => f.createField(db, { name }));
    f.moveField(db, ids[2]!, -1);
    f.moveField(db, ids[0]!, -1); // already first
    expect(f.listFields(db).map((x) => x.name)).toEqual(['A', 'C', 'B']);
  });

  it('changes kind only when what people have fits, converting it', () => {
    const id = f.createField(db, { name: 'Kids' });
    const a = m.createPerson(db, { firstName: 'Ana' });
    const b = m.createPerson(db, { firstName: 'Ben' });
    f.setFieldValue(db, a, id, '1,000');
    f.setFieldValue(db, b, id, 'two');
    expect(() => f.updateField(db, id, { name: 'Kids', kind: 'number' })).toThrow(
      '1 person has something that doesn’t fit, like “two”',
    );
    expect(valueOf(a, 'Kids')).toBe('1,000'); // nothing half-done
    f.setFieldValue(db, b, id, '2');
    f.updateField(db, id, { name: 'Children', kind: 'number' });
    expect(valueOf(a, 'Children')).toBe('1000');
  });

  it('leaves people alone when their choice is taken away', () => {
    const id = f.createField(db, { name: 'Diet', kind: 'choice', options: ['Vegan', 'Fish'] });
    const a = m.createPerson(db, { firstName: 'Ana' });
    f.setFieldValue(db, a, id, 'fish');
    f.updateField(db, id, { name: 'Diet', options: ['Vegan'] });
    f.setFieldValue(db, a, id, 'Fish'); // saving the edit form unchanged
    expect(valueOf(a, 'Diet')).toBe('Fish');
    expect(() => f.setFieldValue(db, a, id, 'Meat')).toThrow('isn’t one of the choices');
  });
});

describe('the trash', () => {
  it('hides a field with its values, and brings both back', () => {
    const id = f.createField(db, { name: 'Diet' });
    const a = m.createPerson(db, { firstName: 'Ana' });
    f.createField(db, { name: 'Other' });
    f.setFieldValue(db, a, id, 'Vegan');
    trash.moveToTrash(db, 'field', id);
    expect(f.fieldsForPerson(db, a).map((x) => x.name)).toEqual(['Other']);
    expect(trash.trashCount(db)).toBe(1);
    expect(trash.listTrash(db)[0]).toMatchObject({
      title: 'Diet',
      detail: 'Filled in for 1 person',
    });
    // The name is free meanwhile, so the old one comes back with a number.
    f.createField(db, { name: 'diet' });
    trash.restoreFromTrash(db, 'field', id);
    expect(valueOf(a, 'Diet (2)')).toBe('Vegan');
  });

  it('is gone for good once emptied', () => {
    const id = f.createField(db, { name: 'Diet' });
    const a = m.createPerson(db, { firstName: 'Ana' });
    f.setFieldValue(db, a, id, 'Vegan');
    trash.purge(db, 'field', id); // not in the trash: nothing happens
    expect(valueOf(a, 'Diet')).toBe('Vegan');
    trash.moveToTrash(db, 'field', id);
    trash.emptyTrash(db);
    expect(db.select().from(customValues).all()).toEqual([]);
  });
});

describe('merging and exporting', () => {
  it('keeps the kept person’s values and fills gaps from the other', () => {
    const diet = f.createField(db, { name: 'Diet' });
    const size = f.createField(db, { name: 'Size' });
    const keep = m.createPerson(db, { firstName: 'Ana' });
    const drop = m.createPerson(db, { firstName: 'Ana' });
    f.setFieldValue(db, keep, diet, 'Vegan');
    f.setFieldValue(db, drop, diet, 'Fish');
    f.setFieldValue(db, drop, size, 'M');
    m.mergePeople(db, keep, drop);
    expect(valueOf(keep, 'Diet')).toBe('Vegan');
    expect(valueOf(keep, 'Size')).toBe('M');
    expect(db.select().from(customValues).all()).toHaveLength(2);
  });

  it('adds a CSV column each, never one that passes for a built-in', () => {
    const a = m.createPerson(db, { firstName: 'Ana', city: 'Austin' });
    f.setFieldValue(db, a, f.createField(db, { name: 'Diet' }), 'Vegan');
    f.setFieldValue(db, a, f.createField(db, { name: 'city' }), 'Lima');
    const [head, row] = parseCsv(exportCsv(db)) as [string[], string[]];
    const at = (h: string) => row[head.indexOf(h)];
    expect(at('Diet')).toBe('Vegan');
    expect(at('City')).toBe('Austin');
    expect(at('city (custom)')).toBe('Lima');
    const json = JSON.parse(exportJson(db));
    expect(json.tables.custom_fields).toHaveLength(2);
    expect(json.tables.custom_values).toHaveLength(2);
  });
});

describe('API and MCP', () => {
  const call = async (method: string, path: string, body: Record<string, unknown> = {}) => {
    const res = handleApi(db, {
      method,
      path: path.split('/'),
      query: new URLSearchParams(),
      body,
      origin: 'http://x',
      key: { id: 'k', name: 'test', scope: 'write' },
    });
    return { status: res.status, body: await res.json() };
  };

  it('defines, sets, reads and clears fields by name', async () => {
    await call('POST', 'fields', { name: 'Kids', kind: 'number' });
    const made = await call('POST', 'fields', {
      name: 'Diet',
      kind: 'choice',
      options: ['Vegan', 'Fish'],
    });
    expect(made).toMatchObject({ status: 201, body: { name: 'Diet', options: ['Vegan', 'Fish'] } });
    await call('POST', 'fields', { name: 'Smokes', kind: 'yesno' });
    const p = await call('POST', 'people', {
      name: 'Ana Ray',
      fields: { diet: 'vegan', Kids: 2, Smokes: false },
    });
    expect(p.body.fields).toEqual({ Kids: 2, Diet: 'Vegan', Smokes: false });
    const cleared = await call('PATCH', `people/${p.body.id}`, { fields: { Kids: null } });
    expect(cleared.body.fields).toEqual({ Diet: 'Vegan', Smokes: false });
  });

  it('changes nothing when any of it is wrong', async () => {
    await call('POST', 'fields', { name: 'Kids', kind: 'number' });
    const bad = await call('POST', 'people', { name: 'Ana Ray', fields: { Kids: 'lots' } });
    expect(bad).toMatchObject({ status: 400, body: { error: 'Kids: “lots” isn’t a number.' } });
    expect(db.select().from(people).all()).toEqual([]);

    const id = m.createPerson(db, { firstName: 'Ana' });
    const unknown = await call('PATCH', `people/${id}`, {
      city: 'Lima',
      fields: { Shoe: '42' },
    });
    expect(unknown.body.error).toContain('You have: Kids');
    expect(db.select().from(people).where(eq(people.id, id)).get()!.city).toBeNull();
  });

  it('works through MCP', async () => {
    const id = m.createPerson(db, { firstName: 'Ana', lastName: 'Ray' });
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const res = handleMcpBody(db, 'write', {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      return (await res.json()).result.structuredContent;
    };
    await rpc('add_custom_field', { name: 'Diet' });
    expect(await rpc('list_custom_fields', {})).toMatchObject({ fields: [{ name: 'Diet' }] });
    const got = await rpc('update_person', { person: 'Ana Ray', fields: { Diet: 'Vegan' } });
    expect(got).toMatchObject({ id, fields: { Diet: 'Vegan' } });
  });
});
