import { describe, expect, it } from 'vitest';
import { findNames, nameVariants, nameWords, typoDistance } from '../src/names';

const entry = (name: string, rank = 5) => ({ id: name, words: nameWords(name), rank });
const list = [
  entry('Robert Hale'),
  entry('Roberta Quinn'),
  entry('Bobby Tables'),
  entry('Michael Chen'),
  entry('Michelle Park'),
  entry('Sarah Lindqvist'),
  entry('José García'),
  entry('Alexander Holt'),
  entry('Alexandra Voss', 1),
  entry('Sandy Beach'),
];
const names = (q: string) => findNames(list, q).map((h) => h.entry.id);

describe('nameVariants', () => {
  it('goes both ways between a name and its short forms', () => {
    expect(nameVariants('bob')).toContain('robert');
    expect(nameVariants('Robert')).toContain('bob');
    expect(nameVariants('jon')).toContain('john');
    expect(nameVariants('José')).toContain('pepe');
    expect(nameVariants('lighthouse')).toEqual([]);
  });

  it('keeps a short name used by several to those names', () => {
    expect(nameVariants('alex')).toEqual(expect.arrayContaining(['alexander', 'alexandra']));
    expect(nameVariants('alex')).not.toContain('sandy');
  });
});

describe('typoDistance', () => {
  it('counts a missing, extra, wrong or swapped letter as one', () => {
    expect(typoDistance('sarah', 'sarah')).toBe(0);
    expect(typoDistance('sarha', 'sarah')).toBe(1);
    expect(typoDistance('asrah', 'sarah')).toBe(1);
    expect(typoDistance('saraah', 'sarah')).toBe(1);
    expect(typoDistance('lindqist', 'lindqvist')).toBe(1);
  });

  it('allows for a word still being typed', () => {
    expect(typoDistance('micheal', 'michaelson')).toBe(1);
    expect(typoDistance('lindqs', 'lindqvist')).toBe(1);
  });

  it('gives short words, numbers and other first letters no slack', () => {
    expect(typoDistance('ana', 'anb')).toBeNull();
    expect(typoDistance('2026', '2025')).toBeNull();
    expect(typoDistance('karen', 'daren')).toBeNull();
    expect(typoDistance('sarah', 'simon')).toBeNull();
  });
});

describe('findNames', () => {
  it('matches the start of any word, whatever the order or accents', () => {
    expect(names('sar')).toEqual(['Sarah Lindqvist']);
    expect(names('lind sar')).toEqual(['Sarah Lindqvist']);
    expect(names('jose garcia')).toEqual(['José García']);
    expect(names('nobody')).toEqual([]);
    expect(names(' ')).toEqual([]);
  });

  it('puts what was typed before nicknames, and the closest people first', () => {
    expect(names('bob')).toEqual(['Bobby Tables', 'Robert Hale']);
    expect(names('alex')).toEqual(['Alexandra Voss', 'Alexander Holt']);
    expect(findNames(list, 'bob hale')).toMatchObject([
      { entry: { id: 'Robert Hale' }, match: 'nickname' },
    ]);
  });

  it('forgives typos only when nothing else matches', () => {
    expect(findNames(list, 'lindqivst')).toMatchObject([
      { entry: { id: 'Sarah Lindqvist' }, match: 'typo' },
    ]);
    expect(names('mich')).toEqual(['Michael Chen', 'Michelle Park']);
  });
});
