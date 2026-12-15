import { describe, it, expect } from 'vitest';
import {
  activeMentionQuery,
  domainOf,
  effectiveCadence,
  formatPartialDate,
  guessContactKind,
  inverseRelationship,
  mentionToken,
  mentionsToLinks,
  mentionsToText,
  nextOccurrence,
  normalizeContact,
  parseMentions,
  parsePartialDate,
  splitName,
  touchHealth,
} from '../src/shared';

describe('mentions', () => {
  const body = `Lunch with ${mentionToken('Sam Lee', 'per_abc123')} and ${mentionToken('Stripe', 'co_xyz789')}; ${mentionToken('Sam Lee', 'per_abc123')} paid.`;
  it('parses each mention once', () => {
    expect(parseMentions(body)).toEqual([
      { name: 'Sam Lee', id: 'per_abc123', kind: 'person' },
      { name: 'Stripe', id: 'co_xyz789', kind: 'company' },
    ]);
  });
  it('renders links and plain text', () => {
    expect(mentionsToLinks(body)).toContain('[@Sam Lee](/people/per_abc123)');
    expect(mentionsToLinks(body)).toContain('[@Stripe](/companies/co_xyz789)');
    expect(mentionsToText(body)).toBe('Lunch with @Sam Lee and @Stripe; @Sam Lee paid.');
  });
  it('keeps tokens parseable whatever the name', () => {
    expect(parseMentions(mentionToken('A [weird] (name)', 'per_abcdef'))[0]?.name).toBe(
      'A weird name',
    );
  });
  it('finds the @query being typed', () => {
    expect(activeMentionQuery('hi @sa', 6)).toEqual({ query: 'sa', start: 3 });
    expect(activeMentionQuery('@', 1)).toEqual({ query: '', start: 0 });
    expect(activeMentionQuery('mail me@example', 15)).toBeNull();
    expect(activeMentionQuery('no mention', 10)).toBeNull();
  });
});

describe('dates', () => {
  it('finds the next birthday, including Feb 29 in other years', () => {
    expect(nextOccurrence(3, 14, '2026-12-15')).toEqual({
      date: '2027-03-14',
      daysAway: 89,
      year: 2027,
    });
    expect(nextOccurrence(12, 15, '2026-12-15').daysAway).toBe(0);
    expect(nextOccurrence(2, 29, '2027-01-01').date).toBe('2027-02-28');
    expect(nextOccurrence(2, 29, '2027-12-01').date).toBe('2028-02-29');
  });
  it('accepts partial dates for when you met', () => {
    expect(parsePartialDate('2019')).toBe('2019');
    expect(parsePartialDate('2019-6')).toBe('2019-06');
    expect(parsePartialDate('2019-02-30')).toBeNull();
    expect(parsePartialDate('June')).toBeNull();
    expect(formatPartialDate('2019-06')).toBe('June 2019');
    expect(formatPartialDate('2019-06-14')).toBe('June 14, 2019');
  });
});

describe('contacts and names', () => {
  it('normalizes for duplicate finding', () => {
    expect(normalizeContact('email', ' Sam@Example.COM ')).toBe('sam@example.com');
    expect(normalizeContact('phone', '(512) 555-0100')).toBe('5125550100');
    expect(normalizeContact('phone', '1-512-555-0100')).toBe('5125550100');
    expect(normalizeContact('phone', '+1 512 555 0100')).toBe('+15125550100');
    expect(normalizeContact('url', 'https://www.LinkedIn.com/in/sam/')).toBe('linkedin.com/in/sam');
  });
  it('guesses kinds and domains', () => {
    expect(guessContactKind('sam@x.io')).toBe('email');
    expect(guessContactKind('+44 20 7946 0958')).toBe('phone');
    expect(guessContactKind('linkedin.com/in/sam')).toBe('social');
    expect(domainOf('https://www.Stripe.com/about')).toBe('stripe.com');
    expect(domainOf('sarah@stripe.com')).toBe('stripe.com');
    expect(domainOf('not a domain')).toBeNull();
  });
  it('splits names', () => {
    expect(splitName('Sarah van der Berg')).toEqual({
      firstName: 'Sarah',
      lastName: 'van der Berg',
    });
    expect(splitName('Cher')).toEqual({ firstName: 'Cher', lastName: null });
  });
  it('reads relationships from the other side', () => {
    expect(inverseRelationship('child')).toBe('parent');
    expect(inverseRelationship('partner')).toBe('partner');
  });
});

describe('cadence', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const daysAgo = (n: number) => new Date(now.getTime() - n * 864e5);
  it('uses the person’s cadence over the circle’s, and 0 means never', () => {
    expect(effectiveCadence(null, 30)).toBe(30);
    expect(effectiveCadence(7, 30)).toBe(7);
    expect(effectiveCadence(0, 30)).toBeNull();
  });
  it('goes green, yellow, red', () => {
    expect(touchHealth(daysAgo(5), 30, now).health).toBe('ok');
    expect(touchHealth(daysAgo(26), 30, now).health).toBe('soon');
    expect(touchHealth(daysAgo(31), 30, now).health).toBe('due');
    expect(touchHealth(daysAgo(31), null, now).health).toBe('none');
    expect(touchHealth(daysAgo(31), 30, now, new Date(now.getTime() + 864e5)).health).toBe('ok');
  });
});
