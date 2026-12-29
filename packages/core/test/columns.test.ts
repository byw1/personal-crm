import { describe, expect, it } from 'vitest';
import { openAsBlob } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  columnFields,
  contactsFromColumns,
  csvSeparator,
  dateCells,
  guessColumns,
  guessDateOrder,
  guessFieldKind,
  guessHistoryColumns,
  historyFromColumns,
  historyKind,
  looksLikeHistory,
  parseAnyDay,
  parseCsv,
  parseTimeOfDay,
  readXlsx,
} from '../src/shared';

const fixture = (name: string) =>
  openAsBlob(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));

describe('reading dates', () => {
  it('works out day-first or month-first from the whole column', () => {
    expect(guessDateOrder(['03/04/2025', '25/12/2025'])).toBe('dmy');
    expect(guessDateOrder(['03/04/2025', '12/25/2025'])).toBe('mdy');
    expect(guessDateOrder(['03/04/2025', '05/06/2025'])).toBeNull();
    expect(guessDateOrder(['2025-04-03'])).toBeNull();
    // In order as day-first, jumping back as month-first.
    expect(guessDateOrder(['01/02/25', '05/02/25', '02/03/25'], { sorted: true })).toBe('dmy');
  });

  it('reads the usual spellings and refuses days that don’t exist', () => {
    expect(parseAnyDay('2025-04-03T10:00:00Z', 'mdy')).toBe('2025-04-03');
    expect(parseAnyDay('03/04/2025', 'mdy')).toBe('2025-03-04');
    expect(parseAnyDay('03/04/2025 14:00', 'dmy')).toBe('2025-04-03');
    expect(parseAnyDay('3.4.25', 'dmy')).toBe('2025-04-03');
    expect(parseAnyDay('15 Mar 2021', 'mdy')).toBe('2021-03-15');
    expect(parseAnyDay('March 5th, 2021', 'dmy')).toBe('2021-03-05');
    expect(parseAnyDay('Tuesday, March 5, 2021 3:00 PM', 'dmy')).toBe('2021-03-05');
    expect(parseAnyDay('02/30/2025', 'mdy')).toBeNull();
    expect(parseAnyDay('soon', 'mdy')).toBeNull();
    expect(parseTimeOfDay('2025-04-03 09:05')).toBe('09:05');
    expect(parseTimeOfDay('4/3/2025 12:15 AM')).toBe('00:15');
    expect(parseTimeOfDay('4/3/2025')).toBeNull();
  });
});

describe('matching columns', () => {
  it('finds the separator Excel used', () => {
    expect(csvSeparator('Name;Email\nSam;s@x.com\n')).toBe(';');
    expect(csvSeparator('Name\tNote\nSam\ta, b, c\n')).toBe('\t');
    expect(csvSeparator('Name,Note\nSam,a; b; c\n')).toBe(',');
  });

  it('guesses HubSpot- and Pipedrive-style headers', () => {
    const header = [
      'Record ID',
      'First Name',
      'Last Name',
      'Email',
      'Phone Number',
      'Contact owner',
      'Lead Status',
      'Associated Company',
      'T-shirt size',
    ];
    const rows = [['551', 'Sam', 'Lee', 'sam@x.com', '512 555 0100', 'Me', 'NEW', 'Acme', 'M']];
    expect(guessColumns(header, rows)).toEqual([
      'skip',
      'firstName',
      'lastName',
      'email',
      'phone',
      'skip',
      'skip',
      'company',
      'extra',
    ]);
    expect(
      guessColumns(
        [
          'Person - Name',
          'Person - Email - Work',
          'Person - Phone - Mobile',
          'Person - Organization',
          'Person - ID',
        ],
        [['Sam Lee', 's@x.com', '1', 'Acme', '9']],
      ),
    ).toEqual(['fullName', 'email', 'phone', 'company', 'skip']);
  });

  it('reads the cells when the header doesn’t help, and skips consent boxes', () => {
    expect(
      guessColumns(
        ['A', 'B', 'C', 'Email'],
        [['a@x.com', 'linkedin.com/in/a', '+1 512 555 0100', 'Yes']],
      ),
    ).toEqual(['email', 'link', 'phone', 'skip']);
  });

  it('makes contacts, splits lists, and keeps what it can’t place', () => {
    const header = ['Name', 'Work Email', 'Tags', 'Circle', 'Birthday', 'Last contacted', 'Pet'];
    const rows = [
      ['Lee, Sam', 'a@x.com; b@x.com', 'climbing, work', 'Close', '4/12', '01/05/2026', 'Rex'],
      ['Ana Ruiz', '', '', '', 'April 9', 'ages ago', ''],
      ['', '', '', '', '', '', 'Nobody'],
    ];
    const fields = guessColumns(header, rows);
    expect(fields).toEqual([
      'fullName',
      'email',
      'tags',
      'circle',
      'birthday',
      'lastContact',
      'extra',
    ]);
    expect(dateCells(rows, fields)).toContain('01/05/2026');
    const r = contactsFromColumns(header, rows, fields, 'mdy');
    expect(r).toMatchObject({ skipped: 1, misfits: 1 });
    expect(r.contacts[0]).toMatchObject({
      firstName: 'Sam',
      lastName: 'Lee',
      emails: [
        { value: 'a@x.com', label: 'work' },
        { value: 'b@x.com', label: 'work' },
      ],
      groups: ['climbing', 'work'],
      circle: 'Close',
      birthday: { month: 4, day: 12, year: null },
      lastContact: '2026-01-05',
      note: 'Pet: Rex',
    });
    expect(r.contacts[1]).toMatchObject({
      birthday: { month: 4, day: 9, year: null },
      lastContact: null,
      note: 'Last contacted: ages ago',
    });
  });

  it('tells a call log from a list of people, and reads it', () => {
    const log = parseCsv(
      'Activity Date,Type,Contact,Subject,Notes\n2025-04-03 09:30,Phone call,Sam Lee,Catch-up,Moving to Denver\n2025-04-04,Note,Sam Lee,,Likes tea\n,Call,Sam Lee,,x\n',
    );
    const [header, ...rows] = log as [string[], ...string[][]];
    expect(looksLikeHistory(header, rows)).toBe(true);
    const fields = guessHistoryColumns(header, rows);
    expect(fields).toEqual(['date', 'type', 'person', 'subject', 'body']);
    const r = historyFromColumns(rows, fields, 'mdy');
    expect(r.skipped).toBe(1);
    expect(r.items).toEqual([
      {
        who: { name: 'Sam Lee', email: null, phone: null },
        day: '2025-04-03',
        time: '09:30',
        kind: 'call',
        body: 'Catch-up\n\nMoving to Denver',
      },
      {
        who: { name: 'Sam Lee', email: null, phone: null },
        day: '2025-04-04',
        time: null,
        kind: 'note',
        body: 'Likes tea',
      },
    ]);
    expect(
      looksLikeHistory(
        ['Name', 'Email', 'Company', 'Notes', 'Created'],
        [['a', 'a@x.co', 'b', 'c', '2025-01-01']],
      ),
    ).toBe(false);
  });

  it('knows the old app’s words for things', () => {
    expect(
      ['Phone Call', 'MEETING', 'SMS', 'Zoom', 'LinkedIn message', 'Task', ''].map(historyKind),
    ).toEqual(['call', 'meet', 'text', 'video', 'social', 'other', 'note']);
  });
});

describe('columns that are custom fields', () => {
  const known = [
    { id: 'f1', name: 'Diet', kind: 'choice' as const, options: ['Vegan', 'Vegetarian'] },
    { id: 'f2', name: 'City', kind: 'text' as const, options: [] },
  ];

  it('finds the ones you have, and reads our own export back', () => {
    const header = ['Name', 'diet', 'City', 'City (custom)', 'Shoe size (custom)', 'Hobby'];
    const rows = [['Sam Lee', 'vegan', 'Austin', 'Old town', '42', 'Chess']];
    const guess = guessColumns(header, rows, known);
    expect(guess).toEqual(['fullName', 'field:f1', 'city', 'field:f2', 'newField', 'extra']);
    const { contacts } = contactsFromColumns(header, rows, guess, 'mdy', known);
    expect(contacts[0]!.city).toBe('Austin');
    expect(contacts[0]!.custom).toEqual([
      { name: 'Diet', kind: 'choice', options: ['Vegan', 'Vegetarian'], value: 'Vegan' },
      { name: 'City', kind: 'text', options: [], value: 'Old town' },
      { name: 'Shoe size', kind: 'number', options: [], value: '42' },
    ]);
    expect(contacts[0]!.note).toBe('Hobby: Chess');
  });

  it('keeps what doesn’t fit in the note', () => {
    const r = contactsFromColumns(
      ['Name', 'Diet', 'Shirt', 'Shirt'],
      [['Sam Lee', 'Paleo', 'M', 'L']],
      ['fullName', 'field:f1', 'newField', 'newField'],
      'mdy',
      known,
    );
    expect(r.misfits).toBe(2);
    expect(r.contacts[0]!.note).toBe('Diet: Paleo  \nShirt: L');
    expect(r.contacts[0]!.custom).toMatchObject([{ name: 'Shirt', value: 'M' }]);
  });

  it('works out the kind from the cells', () => {
    const kinds: [string[], string][] = [
      [['yes', 'No'], 'yesno'],
      [['1', '0'], 'number'],
      [['1,200', '3.5'], 'number'],
      [['007', '12'], 'text'],
      [['+15125550188'], 'text'],
      [['3/4/2025', '25/12/2024'], 'date'],
      [['https://a.co/x', 'www.b.co'], 'link'],
      [['node.js', 'a.b'], 'text'],
      [['M', 'L'], 'text'],
      [[], 'text'],
    ];
    for (const [cells, kind] of kinds)
      expect([cells, guessFieldKind(cells)]).toEqual([cells, kind]);
  });

  it('reads their dates the way round the column is', () => {
    const header = ['Name', 'Anniversary'];
    const rows = [['Sam Lee', '03/04/2025']];
    const pick = ['fullName', 'newField'] as const;
    const fields = columnFields(header, rows, pick, []);
    expect(dateCells(rows, pick, fields)).toEqual(['03/04/2025']);
    expect(contactsFromColumns(header, rows, pick, 'dmy').contacts[0]!.custom).toMatchObject([
      { kind: 'date', value: '2025-04-03' },
    ]);
  });
});

describe('Excel workbooks', () => {
  it('reads text, long numbers and dates, and drops empty sheets', async () => {
    const sheets = await readXlsx(await fixture('people.xlsx'));
    expect(sheets.map((s) => s.name)).toEqual(['Friends & family']);
    const [header, ...rows] = sheets[0]!.rows as [string[], ...string[][]];
    expect(rows[0]).toEqual([
      'Priya Natarajan',
      'priya@example.com',
      '15125550188',
      'Northwind & Co',
      '1988-07-23',
      '2026-11-02 09:30',
      'Dosa',
      'Robin',
    ]);
    const r = contactsFromColumns(header, rows, guessColumns(header, rows), 'mdy');
    expect(r.skipped).toBe(1);
    expect(r.contacts.map((c) => [c.firstName, c.lastName, c.lastContact])).toEqual([
      ['Priya', 'Natarajan', '2026-11-02'],
      ['Marcus', 'Lee', '2026-10-14'],
    ]);
  });

  it('says so when it isn’t a workbook', async () => {
    await expect(readXlsx(new Blob(['hello']))).rejects.toThrow(/zip/);
    await expect(readXlsx(await fixture('chat.zip'))).rejects.toThrow(/Excel/);
  });
});
