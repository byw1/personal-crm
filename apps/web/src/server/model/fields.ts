/**
 * Custom fields: defining them, and what each person has. Values go through
 * `setFieldValue(s)`, which checks them against the field's kind, so every
 * writer (pages, API, MCP, imports) stores the same shapes.
 */
import {
  and,
  asc,
  customFields,
  customValues,
  eq,
  inArray,
  isNull,
  sql,
  type CustomField,
  type Database,
} from '@crm/db';
import {
  FIELD_KINDS,
  formatFieldValue,
  MAX_FIELD_NAME,
  MAX_FIELD_OPTIONS,
  parseFieldValue,
  type FieldKind,
} from '@crm/core/shared';
import { InputError } from './mutations';

const MAX_FIELDS = 100;

/** The fields in use, in the order you put them. */
export function listFields(db: Database): CustomField[] {
  return db
    .select()
    .from(customFields)
    .where(isNull(customFields.deletedAt))
    .orderBy(asc(customFields.sort), asc(customFields.createdAt))
    .all();
}

/** Fields with how many people have each one filled in. */
export function listFieldsWithCounts(db: Database): (CustomField & { people: number })[] {
  const counts = new Map(
    db
      .select({ id: customValues.fieldId, n: sql<number>`count(*)` })
      .from(customValues)
      .groupBy(customValues.fieldId)
      .all()
      .map((r) => [r.id, r.n]),
  );
  return listFields(db).map((f) => ({ ...f, people: counts.get(f.id) ?? 0 }));
}

export function getField(db: Database, id: string): CustomField {
  const f = db.select().from(customFields).where(eq(customFields.id, id)).get();
  if (!f || f.deletedAt) throw new InputError('That field is gone. Reload and try again.');
  return f;
}

/** A field by id or name (any case). */
export function findField(db: Database, idOrName: string): CustomField | null {
  const v = idOrName.trim().toLowerCase();
  return listFields(db).find((f) => f.id === v || f.name.toLowerCase() === v) ?? null;
}

export interface FieldInput {
  name: string;
  kind?: string;
  options?: string[];
}

function checkName(db: Database, raw: string, exceptId?: string): string {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) throw new InputError('Name the field.');
  if (name.length > MAX_FIELD_NAME) {
    throw new InputError(`Keep the name under ${MAX_FIELD_NAME} characters.`);
  }
  const twin = findField(db, name);
  if (twin && twin.id !== exceptId) throw new InputError(`You already have “${twin.name}”.`);
  return name;
}

function checkKind(raw: string): FieldKind {
  if (!FIELD_KINDS.includes(raw as FieldKind)) {
    throw new InputError(`The kind is one of ${FIELD_KINDS.join(', ')}.`);
  }
  return raw as FieldKind;
}

function checkOptions(kind: FieldKind, raw: string[]): string[] {
  if (kind !== 'choice') return [];
  const seen = new Map<string, string>();
  for (const o of raw.map((x) => x.trim()).filter(Boolean)) {
    if (!seen.has(o.toLowerCase())) seen.set(o.toLowerCase(), o);
  }
  const options = [...seen.values()];
  if (options.length === 0) throw new InputError('Add at least one choice.');
  if (options.length > MAX_FIELD_OPTIONS) {
    throw new InputError(`Keep it to ${MAX_FIELD_OPTIONS} choices.`);
  }
  return options;
}

export function createField(db: Database, input: FieldInput): string {
  const name = checkName(db, input.name);
  const kind = checkKind(input.kind || 'text');
  const fields = listFields(db);
  if (fields.length >= MAX_FIELDS) throw new InputError(`You can have up to ${MAX_FIELDS} fields.`);
  return db
    .insert(customFields)
    .values({
      name,
      kind,
      options: checkOptions(kind, input.options ?? []),
      sort: Math.max(-1, ...fields.map((f) => f.sort)) + 1,
    })
    .returning({ id: customFields.id })
    .get().id;
}

/**
 * Rename a field, or change its kind or choices. A new kind has to fit what's
 * already filled in. Taking a choice away leaves the people who have it alone.
 */
export function updateField(db: Database, id: string, input: FieldInput): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const field = getField(t, id);
    const name = checkName(t, input.name, id);
    const kind = checkKind(input.kind || field.kind);
    const options = checkOptions(kind, input.options ?? field.options);
    if (kind !== field.kind) {
      const rows = t.select().from(customValues).where(eq(customValues.fieldId, id)).all();
      let bad = 0;
      let example = '';
      for (const r of rows) {
        const parsed = parseFieldValue({ kind, options }, r.value);
        if ('error' in parsed || parsed.value === null) {
          bad++;
          example ||= r.value;
        } else if (parsed.value !== r.value) {
          t.update(customValues)
            .set({ value: parsed.value })
            .where(eq(customValues.id, r.id))
            .run();
        }
      }
      if (bad) {
        throw new InputError(
          `${bad} ${bad === 1 ? 'person has' : 'people have'} something that doesn’t fit, like “${example.slice(0, 60)}”. Change ${bad === 1 ? 'it' : 'those'} first.`,
        );
      }
    }
    t.update(customFields).set({ name, kind, options }).where(eq(customFields.id, id)).run();
  });
}

/** Move a field one place up or down the list. */
export function moveField(db: Database, id: string, by: -1 | 1): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    const ids = listFields(t).map((f) => f.id);
    const from = ids.indexOf(id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to]!, ids[from]!];
    ids.forEach((x, sort) =>
      t.update(customFields).set({ sort }).where(eq(customFields.id, x)).run(),
    );
  });
}

/**
 * Take a field out of the trash. If its name has been used again since, it
 * comes back as "Diet (2)".
 */
export function restoreField(db: Database, id: string): void {
  const f = db.select().from(customFields).where(eq(customFields.id, id)).get();
  if (!f?.deletedAt) return;
  let name = f.name;
  for (let n = 2; findField(db, name); n++) name = `${f.name} (${n})`;
  db.update(customFields).set({ deletedAt: null, name }).where(eq(customFields.id, id)).run();
}

// ─── Values ───────────────────────────────────────────────────────────────────

export interface FieldValue {
  fieldId: string;
  name: string;
  kind: FieldKind;
  options: string[];
  /** As stored, or null when this person doesn't have it. */
  value: string | null;
  /** As people read it. */
  text: string | null;
}

/** Every field with what this person has for it. */
export function fieldsForPerson(db: Database, personId: string): FieldValue[] {
  const mine = new Map(
    db
      .select()
      .from(customValues)
      .where(eq(customValues.personId, personId))
      .all()
      .map((v) => [v.fieldId, v.value]),
  );
  return listFields(db).map((f) => {
    const value = mine.get(f.id) ?? null;
    return {
      fieldId: f.id,
      name: f.name,
      kind: f.kind,
      options: f.options,
      value,
      text: value === null ? null : formatFieldValue(f.kind, value),
    };
  });
}

/** Filled-in values for these people (everyone when left out): person → field → value. */
export function fieldValuesFor(
  db: Database,
  personIds?: string[],
): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const rows = db
    .select({
      personId: customValues.personId,
      fieldId: customValues.fieldId,
      value: customValues.value,
    })
    .from(customValues)
    .where(personIds ? inArray(customValues.personId, personIds) : undefined)
    .all();
  for (const r of rows) {
    let mine = out.get(r.personId);
    if (!mine) out.set(r.personId, (mine = new Map()));
    mine.set(r.fieldId, r.value);
  }
  return out;
}

/** What someone has for one field, as stored. */
export function getFieldValue(db: Database, personId: string, fieldId: string): string | null {
  return (
    db
      .select({ value: customValues.value })
      .from(customValues)
      .where(and(eq(customValues.personId, personId), eq(customValues.fieldId, fieldId)))
      .get()?.value ?? null
  );
}

/** Set one field for someone; empty clears it. */
export function setFieldValue(
  db: Database,
  personId: string,
  fieldId: string,
  raw: string | null,
): void {
  const field = getField(db, fieldId);
  const where = and(eq(customValues.personId, personId), eq(customValues.fieldId, fieldId));
  const had = db.select().from(customValues).where(where).get();
  // Unchanged is always fine, even a choice that has since been taken away.
  if ((had?.value ?? '') === (raw ?? '').trim()) return;
  const parsed = parseFieldValue(field, raw ?? '');
  if ('error' in parsed) throw new InputError(`${field.name}: ${parsed.error}`);
  if (parsed.value === null) {
    db.delete(customValues).where(where).run();
  } else if (had) {
    db.update(customValues).set({ value: parsed.value }).where(where).run();
  } else {
    db.insert(customValues).values({ personId, fieldId, value: parsed.value }).run();
  }
}

/** Set several fields by name or id, as the API and imports send them. All or nothing. */
export function setFieldValues(
  db: Database,
  personId: string,
  values: Record<string, unknown>,
): void {
  db.transaction((tx) => {
    const t = tx as unknown as Database;
    for (const [key, raw] of Object.entries(values)) {
      const field = findField(t, key);
      if (!field) {
        const names = listFields(t).map((f) => f.name);
        throw new InputError(
          names.length
            ? `No custom field called “${key}”. You have: ${names.join(', ')}.`
            : `No custom field called “${key}”. Add it first.`,
        );
      }
      if (raw !== null && !['string', 'number', 'boolean'].includes(typeof raw)) {
        throw new InputError(`${field.name}: give text, a number, true or false, or null.`);
      }
      setFieldValue(t, personId, field.id, raw === null ? null : String(raw));
    }
  });
}

/** Move `dropId`'s values to `keepId` where they have none (merging duplicates). */
export function mergeFieldValues(db: Database, keepId: string, dropId: string): void {
  db.update(customValues)
    .set({ personId: keepId })
    .where(
      and(
        eq(customValues.personId, dropId),
        sql`${customValues.fieldId} not in (select k.field_id from custom_values k where k.person_id = ${keepId})`,
      ),
    )
    .run();
}
