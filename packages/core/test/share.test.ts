import { describe, expect, it } from 'vitest';
import { cleanLink, readShare } from '../src/share.js';

describe('readShare', () => {
  it('finds the link Chrome puts in the text', () => {
    const r = readShare({
      title: 'A good read',
      text: 'https://example.com/post?id=7&utm_source=x',
    });
    expect(r).toEqual({
      url: 'https://example.com/post?id=7',
      title: 'A good read',
      text: '',
      profile: false,
      name: null,
    });
  });

  it('reads a LinkedIn profile out of a sentence', () => {
    const r = readShare({
      text: 'Check out Jane Doe’s profile https://www.linkedin.com/in/jane-doe-1a2b3c?utm_source=share&utm_medium=android',
    });
    expect(r.url).toBe('https://www.linkedin.com/in/jane-doe-1a2b3c');
    expect(r.profile).toBe(true);
    expect(r.name).toBe('Jane Doe');
    expect(r.text).toBe('Check out Jane Doe’s profile');
  });

  it('does not call a handle a name', () => {
    expect(readShare({ url: 'https://linkedin.com/in/janedoe' }).name).toBeNull();
    expect(readShare({ url: 'https://linkedin.com/in/%E0%A4%A' }).name).toBeNull();
  });

  it('keeps plain text, and drops text that only repeats the title', () => {
    expect(readShare({ text: 'Lunch spot Ana likes' }).text).toBe('Lunch spot Ana likes');
    expect(readShare({ title: 'Hi', text: 'Hi' }).text).toBe('');
    expect(readShare({})).toMatchObject({ url: null, title: '', text: '' });
  });

  it('only keeps web links, without trailing punctuation', () => {
    expect(cleanLink('javascript:alert(1)')).toBeNull();
    expect(cleanLink('https://example.com/a).')).toBe('https://example.com/a');
  });
});
