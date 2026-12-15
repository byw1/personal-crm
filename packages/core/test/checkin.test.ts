import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  cadenceLabel,
  nextRepeat,
  parseCapture,
  snoozePresets,
  snoozeUntil,
} from '../src/shared';

// 2026-12-15 is a Tuesday.
const TUE = '2026-12-15';

describe('day arithmetic', () => {
  it('adds days and months across edges', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
  });
});

describe('snooze presets', () => {
  it('offers tomorrow, the weekend, next Monday, two weeks and next month', () => {
    const p = snoozePresets(TUE);
    expect(p.map((x) => [x.key, x.until])).toEqual([
      ['tomorrow', '2026-12-16'],
      ['weekend', '2026-12-19'],
      ['next-week', '2026-12-21'],
      ['two-weeks', '2026-12-29'],
      ['next-month', '2027-01-15'],
    ]);
  });

  it('skips "this weekend" from Friday, and next week from Sunday is the next day', () => {
    expect(snoozePresets('2026-12-18').some((x) => x.key === 'weekend')).toBe(false);
    expect(snoozeUntil('next-week', '2026-12-20')).toBe('2026-12-21');
    expect(snoozeUntil('next-week', '2026-12-21')).toBe('2026-12-28');
    expect(snoozeUntil('weekend', '2026-12-18')).toBe('2026-12-19');
  });
});

describe('cadences and repeats', () => {
  it('labels cadences', () => {
    expect(cadenceLabel(14)).toBe('Every 2 weeks');
    expect(cadenceLabel(45)).toBe('Every 45 days');
    expect(cadenceLabel(null)).toBe('No check-ins');
  });

  it('moves a repeating reminder past today', () => {
    expect(nextRepeat('2026-12-15', 'weekly', TUE)).toBe('2026-12-22');
    expect(nextRepeat('2026-11-01', 'weekly', TUE)).toBe('2026-12-20');
    expect(nextRepeat('2026-12-15', 'yearly', TUE)).toBe('2027-12-15');
    expect(nextRepeat('2026-12-15', 'none', TUE)).toBeNull();
  });
});

describe('quick capture', () => {
  it('reads the example from the plan', () => {
    const c = parseCapture('Coffee with Sarah from Stripe, follow up in 2 weeks', TUE);
    expect(c.kind).toBe('meet');
    expect(c.names).toEqual([{ text: 'Sarah', firstName: 'Sarah', lastName: null }]);
    expect(c.company).toBe('Stripe');
    expect(c.followUp).toEqual({ dueOn: '2026-12-29', title: null });
  });

  it('reads leading verbs, full names, several people and todos', () => {
    const a = parseCapture('Called Tom Lee about the move. Remind me to send the deck Friday', TUE);
    expect(a.kind).toBe('call');
    expect(a.names.map((n) => [n.firstName, n.lastName])).toEqual([['Tom', 'Lee']]);
    expect(a.followUp).toEqual({ dueOn: '2026-12-18', title: 'Send the deck' });

    const b = parseCapture('Dinner with Ana and Raj Patel at Nopa', TUE);
    expect(b.kind).toBe('meet');
    expect(b.names.map((n) => n.text)).toEqual(['Ana', 'Raj Patel']);
    // "at" after a meetup is the place, not where they work.
    expect(b.company).toBeNull();
    expect(parseCapture('Called Sam at Figma', TUE).company).toBe('Figma');
    expect(b.followUp).toBeNull();

    const c = parseCapture('texted jo happy birthday, check in next month', TUE);
    expect(c.kind).toBe('text');
    expect(c.names).toEqual([]);
    expect(c.followUp?.dueOn).toBe('2027-01-15');
  });

  it('keeps a plain thought as a note and reads @mentions', () => {
    const c = parseCapture('@[Sarah Chen](per_abc123xyz) is moving to Austin in March', TUE);
    expect(c.kind).toBeNull();
    expect(c.mentionIds).toEqual(['per_abc123xyz']);
    expect(c.names).toEqual([]);
    expect(c.followUp).toBeNull();
  });

  it('reads who a plain note is about from how it starts', () => {
    const c = parseCapture('Priya Raman is moving to Austin in March', TUE);
    expect(c.kind).toBeNull();
    expect(c.names.map((n) => n.text)).toEqual(['Priya Raman']);
    expect(parseCapture("Tom's daughter starts college", TUE).names[0]?.firstName).toBe('Tom');
    expect(parseCapture('The deck is due', TUE).names).toEqual([]);
  });

  it('understands word numbers and tomorrow', () => {
    expect(parseCapture('Zoom with Kim, follow up in a couple weeks', TUE).followUp?.dueOn).toBe(
      '2026-12-29',
    );
    expect(parseCapture('Zoom with Kim', TUE).kind).toBe('video');
    expect(parseCapture('drinks w/ Kim', TUE).names[0]?.firstName).toBe('Kim');
    expect(parseCapture('Lunch with Kim; ping her tomorrow', TUE).followUp?.dueOn).toBe(
      '2026-12-16',
    );
  });
});
