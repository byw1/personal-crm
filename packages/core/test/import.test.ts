import { describe, it, expect } from 'vitest';
import {
  detectImportFormat,
  findDuplicates,
  parseBirthday,
  parseContactsFile,
  parseCsv,
  parsePastedContact,
  parseVCards,
  toCsv,
  toVCard,
} from '../src/shared';

const APPLE = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'PRODID:-//Apple Inc.//macOS 15.0//EN',
  'N:Lindqvist;Sarah;Anne;;',
  'FN:Sarah Anne Lindqvist',
  'NICKNAME:Sas',
  'ORG:Stripe;Design',
  'TITLE:Head of Design',
  'item1.EMAIL;type=INTERNET;type=pref:sarah@stripe.com',
  'item1.X-ABLabel:_$!<Other>!$_',
  'EMAIL;type=INTERNET;type=HOME:sarah.l@gmail.com',
  'TEL;type=CELL;type=VOICE;type=pref:+1 (512) 555-0100',
  'item2.ADR;type=HOME;type=pref:;;12 Elm St;Austin;TX;78701;United States',
  'item2.X-ABADR:us',
  'item3.URL;type=pref:https://www.linkedin.com/in/sarahl',
  'item3.X-ABLabel:_$!<HomePage>!$_',
  'X-SOCIALPROFILE;type=instagram:http://instagram.com/sas',
  'BDAY;X-APPLE-OMIT-YEAR=1604:1604-04-12',
  'NOTE:Met at Config.\\nLoves climbing\\, coffee.',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:;;;;',
  'FN:',
  'ORG:Acme Plumbing;',
  'X-ABShowAs:COMPANY',
  'TEL;type=WORK:512 555 0199',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:2.1',
  'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Garc=C3=ADa;Jos=C3=A9;;;',
  'TEL;CELL:5125550123',
  'BDAY:19850301',
  'NOTE:A very long note that goes on and on so that the line is folded at seventy-',
  ' five octets.',
  'END:VCARD',
].join('\r\n');

describe('vCard', () => {
  it('reads Apple Contacts cards, labels, birthdays without a year, and 2.1 cards', () => {
    const [sarah, acme, jose] = parseVCards(APPLE);
    expect(sarah).toMatchObject({
      firstName: 'Sarah Anne',
      lastName: 'Lindqvist',
      nickname: 'Sas',
      company: 'Stripe',
      title: 'Head of Design',
      city: 'Austin',
      region: 'TX',
      birthday: { month: 4, day: 12, year: null },
      note: 'Met at Config.\nLoves climbing, coffee.',
    });
    expect(sarah!.emails).toEqual([
      { value: 'sarah@stripe.com', label: 'Other' },
      { value: 'sarah.l@gmail.com', label: 'home' },
    ]);
    expect(sarah!.phones[0]).toEqual({ value: '+1 (512) 555-0100', label: 'mobile' });
    expect(sarah!.links.map((l) => l.label)).toEqual(['HomePage', 'Instagram']);
    expect(sarah!.addresses[0]!.value).toBe('12 Elm St, Austin, TX 78701, United States');
    expect(acme!.firstName).toBe('Acme Plumbing');
    expect(jose).toMatchObject({ firstName: 'José', lastName: 'García' });
    expect(jose!.birthday).toEqual({ month: 3, day: 1, year: 1985 });
    expect(jose!.note).toContain('seventy-five octets');
  });

  it('round-trips through toVCard', () => {
    const card = toVCard({
      firstName: 'Ana',
      lastName: 'Ruiz; Jr',
      company: 'Acme, Inc',
      emails: [{ value: 'ana@acme.com', label: 'work' }],
      phones: [{ value: '+44 20 7946 0000', label: 'mobile' }],
      birthday: { month: 2, day: 29, year: null },
      summary: 'Line one\nLine two '.repeat(10),
      tags: ['Book club'],
    });
    expect(card.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    const [back] = parseVCards(card);
    expect(back).toMatchObject({
      firstName: 'Ana',
      lastName: 'Ruiz; Jr',
      company: 'Acme, Inc',
      birthday: { month: 2, day: 29, year: null },
    });
    expect(back!.emails[0]).toEqual({ value: 'ana@acme.com', label: 'work' });
    expect(back!.note).toBe('Line one\nLine two '.repeat(10).trim());
  });
});

describe('CSV', () => {
  it('parses quotes, newlines in fields and a BOM, and writes it back', () => {
    const rows = parseCsv('﻿a,b\r\n"x, y","say ""hi""\nthere"\n\n');
    expect(rows).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
    ]);
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('reads a Google Contacts export', () => {
    const csv = [
      'First Name,Middle Name,Last Name,Nickname,Organization Name,Organization Title,Birthday,Notes,Labels,E-mail 1 - Label,E-mail 1 - Value,E-mail 2 - Label,E-mail 2 - Value,Phone 1 - Label,Phone 1 - Value,Address 1 - Label,Address 1 - Formatted,Address 1 - City,Address 1 - Region,Address 1 - Country,Website 1 - Label,Website 1 - Value',
      'Tom,,Becker,,Figma,PM,--07-04,Good egg,* myContacts ::: Climbing,* Work,tom@figma.com ::: tom@b.com,,,Mobile,512-555-0111,Home,"1 Main St\nDenver, CO",Denver,CO,US,Profile,https://linkedin.com/in/tomb',
      ',,,,,,,,,,,,,,,,,,,,,',
    ].join('\n');
    expect(detectImportFormat(csv)).toBe('google');
    const { format, contacts, skipped } = parseContactsFile(csv);
    expect(format).toBe('google');
    expect(skipped).toBe(0);
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({
      firstName: 'Tom',
      lastName: 'Becker',
      company: 'Figma',
      title: 'PM',
      city: 'Denver',
      birthday: { month: 7, day: 4, year: null },
      groups: ['Climbing'],
    });
    expect(contacts[0]!.emails.map((e) => e.value)).toEqual(['tom@figma.com', 'tom@b.com']);
    expect(contacts[0]!.addresses[0]!.value).toBe('1 Main St, Denver, CO');
  });

  it('reads LinkedIn connections, skipping the notes above the header', () => {
    const csv = [
      'Notes:',
      '"When exporting your connection data, you may notice that some of the email addresses are missing."',
      '',
      'First Name,Last Name,URL,Email Address,Company,Position,Connected On',
      'Priya,Shah,https://www.linkedin.com/in/priyashah,,Notion,Engineer,15 Mar 2021',
      ',,https://www.linkedin.com/in/ghost,,,,01 Jan 2020',
    ].join('\n');
    const { format, contacts, skipped } = parseContactsFile(csv);
    expect(format).toBe('linkedin');
    expect(skipped).toBe(1);
    expect(contacts[0]).toMatchObject({
      firstName: 'Priya',
      company: 'Notion',
      title: 'Engineer',
      metOn: '2021-03-15',
      howWeMet: 'Connected on LinkedIn',
    });
    expect(contacts[0]!.links[0]).toEqual({
      value: 'https://www.linkedin.com/in/priyashah',
      label: 'LinkedIn',
    });
  });

  it('reads a plain spreadsheet with a Name column', () => {
    const { format, contacts } = parseContactsFile(
      'Name,Email,Phone,Company\nLee Park,lee@x.io,555 0100 22,Acme\n,only@email.com,,\n',
    );
    expect(format).toBe('csv');
    expect(contacts.map((c) => [c.firstName, c.lastName])).toEqual([
      ['Lee', 'Park'],
      ['Only', null],
    ]);
  });

  it('parses birthdays in the shapes apps write', () => {
    expect(parseBirthday('1990-04-12')).toEqual({ month: 4, day: 12, year: 1990 });
    expect(parseBirthday('--0412')).toEqual({ month: 4, day: 12, year: null });
    expect(parseBirthday('04/12/1990')).toEqual({ month: 4, day: 12, year: 1990 });
    expect(parseBirthday('nope')).toBeNull();
  });
});

describe('paste to fill', () => {
  it('reads an email signature', () => {
    const p = parsePastedContact(`Thanks!

Jane Doe
Head of Partnerships | Acme Labs
M: +1 (415) 555-0134
jane@acme.io
https://www.linkedin.com/in/janedoe
San Francisco, CA`);
    expect(p).toEqual({
      firstName: 'Jane',
      lastName: 'Doe',
      title: 'Head of Partnerships',
      company: 'Acme Labs',
      phone: '+1 (415) 555-0134',
      email: 'jane@acme.io',
      link: 'https://www.linkedin.com/in/janedoe',
      city: 'San Francisco',
    });
  });

  it('reads a LinkedIn page title', () => {
    const p = parsePastedContact('Priya Shah - Staff Engineer - Notion | LinkedIn');
    expect(p).toMatchObject({
      firstName: 'Priya',
      lastName: 'Shah',
      title: 'Staff Engineer',
      company: 'Notion',
    });
  });

  it('reads "Title at Company" and falls back to the email for a name', () => {
    expect(parsePastedContact('Sam Lee\nDesigner at Figma')).toMatchObject({
      firstName: 'Sam',
      title: 'Designer',
      company: 'Figma',
    });
    expect(parsePastedContact('maria.lopez@gmail.com')).toMatchObject({
      firstName: 'Maria',
      lastName: 'Lopez',
    });
  });
});

describe('duplicates', () => {
  it('pairs people who share a detail or a full name, not a first name or an office line', () => {
    const office = { kind: 'phone', value: '512 555 0000' };
    const pairs = findDuplicates([
      {
        id: 'a',
        firstName: 'Sarah',
        lastName: 'Lindqvist',
        contacts: [{ kind: 'email', value: 'S@x.io' }],
      },
      {
        id: 'b',
        firstName: 'Sas',
        lastName: null,
        contacts: [{ kind: 'email', value: 's@x.io ' }],
      },
      { id: 'c', firstName: 'Sarah', lastName: 'Lindqvíst', contacts: [] },
      { id: 'd', firstName: 'Sam', lastName: null, contacts: [] },
      {
        id: 'e',
        firstName: 'Sam',
        lastName: null,
        contacts: [{ kind: 'url', value: 'stripe.com' }],
      },
      {
        id: 'f',
        firstName: 'Q',
        lastName: null,
        contacts: [{ kind: 'url', value: 'https://stripe.com/' }],
      },
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => ({
        id: `o${n}`,
        firstName: `O${n}`,
        lastName: null,
        contacts: [office],
      })),
    ]);
    expect(pairs.map((p) => [p.a, p.b, p.strength])).toEqual([
      ['a', 'b', 'strong'],
      ['a', 'c', 'name'],
    ]);
  });
});
