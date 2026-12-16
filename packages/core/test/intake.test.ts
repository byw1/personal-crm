import { describe, expect, it } from 'vitest';
import { followUpDraft, followUpPlan, mergePasted, parseScannedText } from '../src/intake.js';

describe('parseScannedText', () => {
  it('reads a vCard QR', () => {
    const got = parseScannedText(
      'BEGIN:VCARD\nVERSION:3.0\nN:Doe;Jane;;;\nFN:Jane Doe\nORG:Acme\nTITLE:Head of Design\nEMAIL:jane@acme.com\nTEL;TYPE=CELL:+1 415 555 0134\nURL:https://www.linkedin.com/in/janedoe\nEND:VCARD',
    );
    expect(got).toMatchObject({
      firstName: 'Jane',
      lastName: 'Doe',
      company: 'Acme',
      title: 'Head of Design',
      email: 'jane@acme.com',
      phone: '+1 415 555 0134',
      link: 'https://www.linkedin.com/in/janedoe',
    });
  });

  it('reads a MECARD', () => {
    const got = parseScannedText(
      'MECARD:N:Chen,Sarah;TEL:+14155550000;EMAIL:sarah@stripe.com;ORG:Stripe;;',
    );
    expect(got).toMatchObject({
      firstName: 'Sarah',
      lastName: 'Chen',
      phone: '+14155550000',
      email: 'sarah@stripe.com',
      company: 'Stripe',
    });
  });

  it('guesses a name from a LinkedIn link', () => {
    const got = parseScannedText('https://www.linkedin.com/in/tom-ford-3a9b1c2d');
    expect(got).toMatchObject({ firstName: 'Tom', lastName: 'Ford' });
    expect(got.link).toContain('linkedin.com/in/tom-ford');
  });

  it('reads printed lines like a pasted signature', () => {
    const got = parseScannedText('Jane Doe\nHead of Design at Acme\njane@acme.com');
    expect(got).toMatchObject({
      firstName: 'Jane',
      lastName: 'Doe',
      company: 'Acme',
      email: 'jane@acme.com',
    });
  });

  it('returns nothing for empty text', () => {
    expect(parseScannedText('  ').firstName).toBe('');
  });
});

describe('mergePasted', () => {
  it('fills gaps without overwriting', () => {
    const a = parseScannedText('Jane Doe\njane@acme.com');
    const b = parseScannedText('MECARD:N:Other,Name;TEL:+1555;ORG:Acme;;');
    const m = mergePasted(a, b);
    expect(m.firstName).toBe('Jane');
    expect(m.lastName).toBe('Doe');
    expect(m.phone).toBe('+1555');
    expect(m.company).toBe('Acme');
  });
});

describe('follow-up plan', () => {
  it('schedules thank-you, check-in and coffee from the day you met', () => {
    expect(followUpPlan('2026-12-16', 'Jess')).toEqual([
      { step: 'thanks', dueOn: '2026-12-17', title: 'Send Jess a thank-you' },
      { step: 'checkin', dueOn: '2027-01-06', title: 'Check in with Jess' },
      { step: 'coffee', dueOn: '2027-02-14', title: 'Ask Jess to grab coffee' },
    ]);
  });

  it('drafts mention the event when there is one', () => {
    expect(followUpDraft('thanks', { firstName: 'Jess', event: 'Config' })).toContain('at Config');
    expect(followUpDraft('thanks', { firstName: 'Jess' })).not.toContain(' at ');
    expect(followUpDraft('coffee', { firstName: 'Jess' })).toMatch(/^Hi Jess, .*coffee/);
  });
});
