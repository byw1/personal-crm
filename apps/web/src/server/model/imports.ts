/**
 * The import preview: what each contact in a file would do (make someone
 * new, or fill in someone you already have). Reads only; the writes are
 * `importContacts` in mutations.ts.
 */
import { contactMethods, isNull, people, type Database } from '@crm/db';
import {
  combineContacts,
  contactKeys,
  fullName,
  nameKey,
  parseContactsFile,
  type ImportFormat,
  type ImportedContact,
} from '@crm/core';

export interface ImportMatch {
  id: string;
  name: string;
  /** `detail`: shares an email, phone or profile. `name`: same full name only. */
  why: 'detail' | 'name';
}

export interface ImportRow {
  contact: ImportedContact;
  match: ImportMatch | null;
  /** The suggested choice; the preview lets you change it. */
  action: 'new' | 'merge' | 'skip';
}

export interface ImportPlan {
  format: ImportFormat;
  rows: ImportRow[];
  /** Rows with no name or email at all. */
  skipped: number;
  /** Rows folded together because they were the same person. */
  combined: number;
}

/** Index everyone you have by their details and full name. */
function lookup(db: Database) {
  const everyone = db
    .select({ id: people.id, firstName: people.firstName, lastName: people.lastName })
    .from(people)
    .where(isNull(people.deletedAt))
    .all();
  const names = new Map(everyone.map((p) => [p.id, fullName(p)]));
  const methods = db
    .select({
      personId: contactMethods.personId,
      kind: contactMethods.kind,
      value: contactMethods.value,
    })
    .from(contactMethods)
    .all();
  const byKey = new Map<string, string>();
  for (const m of methods) {
    if (!names.has(m.personId)) continue;
    const d = [{ value: m.value, label: null }];
    const keys = contactKeys({
      emails: m.kind === 'email' ? d : [],
      phones: m.kind === 'phone' ? d : [],
      links: m.kind === 'url' || m.kind === 'social' ? d : [],
    });
    for (const k of keys) if (!byKey.has(k)) byKey.set(k, m.personId);
  }
  const byName = new Map<string, string[]>();
  for (const p of everyone) {
    if (!p.lastName) continue;
    const k = nameKey(p.firstName, p.lastName);
    byName.set(k, [...(byName.get(k) ?? []), p.id]);
  }
  return { names, byKey, byName };
}

export function planImportContacts(db: Database, contacts: ImportedContact[]): ImportRow[] {
  const { names, byKey, byName } = lookup(db);
  return contacts.map((contact) => {
    for (const k of contactKeys(contact)) {
      const id = byKey.get(k);
      if (id)
        return { contact, match: { id, name: names.get(id)!, why: 'detail' }, action: 'merge' };
    }
    const sameName = contact.lastName
      ? byName.get(nameKey(contact.firstName, contact.lastName))
      : undefined;
    if (sameName?.length === 1) {
      const id = sameName[0]!;
      return { contact, match: { id, name: names.get(id)!, why: 'name' }, action: 'merge' };
    }
    return { contact, match: null, action: 'new' };
  });
}

/** Read a file and plan it. */
export function planImport(db: Database, text: string): ImportPlan {
  const parsed = parseContactsFile(text);
  const contacts = combineContacts(parsed.contacts);
  return {
    format: parsed.format,
    rows: planImportContacts(db, contacts),
    skipped: parsed.skipped,
    combined: parsed.contacts.length - contacts.length,
  };
}
