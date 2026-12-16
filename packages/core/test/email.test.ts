import { describe, expect, it } from 'vitest';
import {
  baseDomain,
  companyFromDomain,
  emailWebUrl,
  isWorkDomain,
  newText,
  normalizeCompany,
  parseSignature,
  sameCompany,
  snippetOf,
} from '../src/shared';

const sarah = { firstName: 'Sarah', lastName: 'Chen' };

describe('domains and companies', () => {
  it('knows mail providers from employers', () => {
    expect(isWorkDomain('gmail.com')).toBe(false);
    expect(isWorkDomain('icloud.com')).toBe(false);
    expect(isWorkDomain('stanford.edu')).toBe(false);
    expect(isWorkDomain('figma.com')).toBe(true);
    expect(isWorkDomain('mail.stripe.com')).toBe(true);
    expect(isWorkDomain(null)).toBe(false);
  });

  it('guesses a company from a domain', () => {
    expect(baseDomain('mail.figma.com')).toBe('figma.com');
    expect(baseDomain('london.acme.co.uk')).toBe('acme.co.uk');
    expect(companyFromDomain('blue-bottle.co.uk')).toBe('Blue Bottle');
    expect(companyFromDomain('figma.com')).toBe('Figma');
  });

  it('compares company names loosely', () => {
    expect(normalizeCompany('The Figma, Inc.')).toBe('figma');
    expect(sameCompany('Figma, Inc.', 'figma')).toBe(true);
    expect(sameCompany('Blue Bottle Coffee', 'BlueBottle Coffee')).toBe(true);
    expect(sameCompany('Stripe', 'stripe.com')).toBe(true);
    expect(sameCompany('Stripe', 'Figma')).toBe(false);
    expect(sameCompany(null, 'Figma')).toBe(false);
  });
});

describe('the text of an email', () => {
  const reply = `Sounds great, see you Thursday!

Sarah

On Tue, Dec 1, 2026 at 9:14 AM William <w@example.com> wrote:
> Lunch on Thursday?
> W`;

  it('drops the quoted history', () => {
    expect(newText(reply)).toBe('Sounds great, see you Thursday!\n\nSarah');
    expect(newText('Hi\n\n-----Original Message-----\nFrom: x')).toBe('Hi');
    expect(newText('Hi there\n\nOn Tue, Dec 1, 2026 at 9:14 AM Someone <a@b.c>\nwrote:\n> x')).toBe(
      'Hi there',
    );
  });

  it('makes a one-line snippet without the signature', () => {
    expect(snippetOf(reply)).toBe('Sounds great, see you Thursday! Sarah');
    expect(snippetOf('Short note\n-- \nSarah Chen\nFigma')).toBe('Short note');
    expect(snippetOf('x'.repeat(300))!.length).toBe(200);
    expect(snippetOf('')).toBeNull();
  });
});

describe('signatures', () => {
  it('reads "Name / Title | Company"', () => {
    const job = parseSignature(
      'Thanks!\n\nSarah Chen\nHead of Design | Figma\nsarah@figma.com',
      sarah,
    );
    expect(job).toMatchObject({ title: 'Head of Design', company: 'Figma' });
  });

  it('reads "Title at Company"', () => {
    expect(
      parseSignature(
        'Great to see you.\n\nBest,\nSarah Chen\nVP Product at Linear\n(415) 555-0100',
        sarah,
      ),
    ).toMatchObject({ title: 'VP Product', company: 'Linear' });
  });

  it('reads a title line then a company line', () => {
    expect(
      parseSignature(
        'See you then\n\n--\nSarah Chen\nSenior Product Designer\nNotion Labs\nSan Francisco',
        sarah,
      ),
    ).toMatchObject({ title: 'Senior Product Designer', company: 'Notion Labs' });
  });

  it('reads everything on the name line', () => {
    expect(
      parseSignature('ok!\n\nSarah Chen | Founder & CEO | Acme Robotics', sarah),
    ).toMatchObject({
      title: 'Founder & CEO',
      company: 'Acme Robotics',
    });
  });

  it('skips pronouns and contact lines', () => {
    expect(
      parseSignature(
        'Yes!\n\nSarah Chen (she/her)\nshe/her\nEngineering Manager, Stripe\nm: +1 415 555 0100',
        sarah,
      ),
    ).toMatchObject({ title: 'Engineering Manager', company: 'Stripe' });
  });

  it('ignores the quoted history and other people’s signatures', () => {
    const text = 'Sounds good\n\nSarah\n\nOn Mon, Tom wrote:\n> Tom Ray\n> CEO | Acme';
    expect(parseSignature(text, sarah)).toBeNull();
  });

  it('returns nothing without a clear job', () => {
    expect(parseSignature('Thanks!\n\nSarah', sarah)).toBeNull();
    expect(
      parseSignature('Thanks!\n\nSarah Chen\n415-555-0100\nsarah@gmail.com', sarah),
    ).toBeNull();
    expect(parseSignature('Sarah Chen is coming to dinner, ask her', sarah)).toBeNull();
    expect(parseSignature('', sarah)).toBeNull();
  });
});

describe('links', () => {
  it('opens Gmail by message id, or Mail on a Mac', () => {
    expect(emailWebUrl('gmail', '<abc@mail.gmail.com>')).toBe(
      'https://mail.google.com/mail/u/0/#search/rfc822msgid%3Aabc%40mail.gmail.com',
    );
    expect(emailWebUrl('icloud', 'abc@x')).toBe('message://%3Cabc%40x%3E');
  });
});
