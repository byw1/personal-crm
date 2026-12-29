import { describe, expect, it } from 'vitest';
import {
  clearAllDrafts,
  compareDraft,
  listDrafts,
  readDraft,
  writeDraft,
  type DraftStore,
} from '../src/lib/drafts';

function memory(): DraftStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}
const about = { label: 'Note about Sarah', href: '/people/per_1' };
const f = (value: string, base = '') => ({ value, base });

describe('drafts', () => {
  it('keeps only what changed, and drops a draft that is back where it started', () => {
    const s = memory();
    writeDraft(s, 'n', { body: f('Likes tea'), on: f('2026-01-01', '2026-01-01') }, about);
    expect(readDraft(s, 'n')?.fields).toEqual({ body: f('Likes tea') });
    writeDraft(s, 'n', { body: f('') }, about);
    expect(readDraft(s, 'n')).toBeNull();
    expect(s.map.size).toBe(0);
  });

  it('remembers what the field said when first edited, and notices it changed since', () => {
    const s = memory();
    writeDraft(s, 'n', { body: f('one two', 'one') }, about);
    // The record changed underneath while they kept typing.
    writeDraft(s, 'n', { body: f('one two three', 'uno') }, about);
    const d = readDraft(s, 'n')!;
    expect(d.fields.body).toEqual(f('one two three', 'one'));
    expect(compareDraft(d, { body: f('one', 'one') })).toEqual({ changed: ['body'], stale: false });
    expect(compareDraft(d, { body: f('uno', 'uno') })).toEqual({ changed: ['body'], stale: true });
    // Already in the box, or the box is gone: nothing to restore.
    expect(compareDraft(d, { body: f('one two three', 'uno') }).changed).toEqual([]);
    expect(compareDraft(d, {}).changed).toEqual([]);
  });

  it('lists newest first, expires old ones, and leaves other keys alone', () => {
    const s = memory();
    s.setItem('theme', 'dark');
    s.setItem('crm.draft.bad', '{nope');
    writeDraft(s, 'old', { t: f('x') }, about, new Date('2026-01-01'));
    writeDraft(s, 'a', { t: f('x') }, about, new Date('2026-03-01'));
    writeDraft(s, 'b', { t: f('x') }, about, new Date('2026-03-02'));
    expect(listDrafts(s, new Date('2026-03-03')).map((d) => d.key)).toEqual(['b', 'a']);
    expect(s.map.size).toBe(3);
    writeDraft(s, 'now', { t: f('x') }, about);
    clearAllDrafts(s);
    expect([...s.map.keys()]).toEqual(['theme']);
  });

  it('never throws when storage is full or blocked', () => {
    const s = memory();
    s.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    expect(() => writeDraft(s, 'n', { t: f('x') }, about)).not.toThrow();
    expect(readDraft(null, 'n')).toBeNull();
    expect(listDrafts(null)).toEqual([]);
  });
});
