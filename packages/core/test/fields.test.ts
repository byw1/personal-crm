import { describe, expect, it } from 'vitest';
import { formatFieldValue, parseFieldValue, parseOptions, type FieldKind } from '../src/shared.js';

const parse = (kind: FieldKind, raw: string, options: string[] = []) => {
  const r = parseFieldValue({ kind, options }, raw);
  return 'error' in r ? 'error' : r.value;
};

describe('custom field values', () => {
  it('treats blank as not filled in, for every kind', () => {
    for (const kind of ['text', 'number', 'date', 'link', 'choice', 'yesno'] as const)
      expect(parse(kind, '  ')).toBeNull();
  });

  it('stores numbers plainly', () => {
    expect(parse('number', '1,200.50')).toBe('1200.5');
    expect(parse('number', '-3')).toBe('-3');
    expect(parse('number', '.5')).toBe('0.5');
    expect(parse('number', '0.0000001')).toBe('0.0000001');
    expect(parse('number', '1000000')).toBe('1000000');
    for (const bad of ['1,2', '12 kg', '1e5', 'Infinity', '0x10', '12345678901234567890'])
      expect(parse('number', bad), bad).toBe('error');
  });

  it('takes whole dates that exist', () => {
    expect(parse('date', '2026-02-28')).toBe('2026-02-28');
    expect(parse('date', '2026-2-8')).toBe('2026-02-08');
    for (const bad of ['2026-02-30', '2026', '2026-99-99', 'tomorrow'])
      expect(parse('date', bad), bad).toBe('error');
  });

  it('completes web addresses and refuses anything that could run', () => {
    expect(parse('link', 'example.com/a')).toBe('https://example.com/a');
    expect(parse('link', 'http://example.com')).toBe('http://example.com');
    expect(parse('link', 'example.com:8080/x')).toBe('https://example.com:8080/x');
    for (const bad of [
      'javascript:alert(1)',
      'JavaScript:alert(1).com',
      'javascript:1.example.com',
      'data:text/html,x.y',
      'https://java script.com',
      'nope',
    ])
      expect(parse('link', bad), bad).toBe('error');
  });

  it('matches choices and yes/no in any case', () => {
    expect(parse('choice', 'vegan', ['Vegan', 'None'])).toBe('Vegan');
    expect(parse('choice', 'fish', ['Vegan'])).toBe('error');
    expect(parse('yesno', 'TRUE')).toBe('yes');
    expect(parse('yesno', 'N')).toBe('no');
    expect(parse('yesno', 'maybe')).toBe('error');
  });

  it('reads back nicely', () => {
    expect(formatFieldValue('number', '1200.5')).toBe('1,200.5');
    expect(formatFieldValue('date', '2026-06-14')).toMatch(/June 14.*2026/);
    expect(formatFieldValue('yesno', 'no')).toBe('No');
    expect(formatFieldValue('link', 'https://www.example.com/')).toBe('example.com');
    expect(parseOptions('Vegan, vegan\n Fish ,,')).toEqual(['Vegan', 'Fish']);
  });
});
