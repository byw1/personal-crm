import { describe, expect, it } from 'vitest';
import { openAsBlob } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  chatDays,
  chatNameFromFile,
  guessOwner,
  openZip,
  parseWhatsApp,
  ZipError,
} from '../src/shared';

const zip = () => openAsBlob(fileURLToPath(new URL('./fixtures/chat.zip', import.meta.url)));

describe('WhatsApp chats', () => {
  it('reads an iPhone export out of its zip', async () => {
    const entries = await openZip(await zip());
    const chat = parseWhatsApp(await entries.find((e) => e.name.endsWith('.txt'))!.text())!;
    expect(chat.senders).toEqual([
      { name: 'Tomas Reyes', count: 4 },
      { name: 'Robin Tester', count: 2 },
    ]);
    expect(chat).toMatchObject({
      order: 'mdy',
      orderSure: true,
      from: '2026-11-03',
      to: '2026-11-20',
    });
    expect(chat.messages[1]).toMatchObject({
      time: '09:20',
      text: 'I am! Coffee on Thursday?\nWe could try the new place',
    });
    const days = chatDays(chat.messages, 'Robin Tester', 'Tomas Reyes', { transcript: true });
    expect(days.map((d) => [d.day, d.time, d.sent, d.received, d.calls.length])).toEqual([
      ['2026-11-03', '09:20', 1, 2, 0],
      ['2026-11-05', '18:02', 1, 0, 0],
      ['2026-11-14', '19:30', 0, 0, 1],
      // The 20th isn't here: only they wrote.
    ]);
    expect(days[0]!.transcript).toContain('Tomas: Are you in town this week?\n\nYou: I am!');
    expect(days[2]!.calls).toEqual([{ time: '19:30', video: false, minutes: 12 }]);
    expect(
      chatDays(chat.messages, 'Robin Tester', 'Tomas Reyes', { since: '2026-11-04' })[0],
    ).toMatchObject({ day: '2026-11-05', transcript: null });
  });

  it('reads Android exports with the day first, a 24-hour clock and notices', () => {
    const chat = parseWhatsApp(
      [
        '25/12/2025, 21:04 - Messages and calls are end-to-end encrypted. Tap to learn more.',
        '25/12/2025, 21:04 - Sam Lee: Merry Christmas: to you',
        '02/01/2026, 08:15 - Robin: <Media omitted>',
        '02/01/2026, 08:16 - Sam Lee: Missed voice call',
        '02/01/2026, 08:17 - Sam Lee: Video call me later',
      ].join('\n'),
    )!;
    expect(chat).toMatchObject({ order: 'dmy', orderSure: true });
    expect(chat.messages.map((m) => [m.day, m.time, m.sender, m.kind])).toEqual([
      ['2025-12-25', '21:04', 'Sam Lee', 'text'],
      ['2026-01-02', '08:15', 'Robin', 'media'],
      ['2026-01-02', '08:16', 'Sam Lee', 'missed'],
      ['2026-01-02', '08:17', 'Sam Lee', 'text'],
    ]);
  });

  it('handles other ways of writing the date and time', () => {
    const day = (line: string) => {
      const m = parseWhatsApp(line)?.messages[0];
      return m ? `${m.day} ${m.time} ${m.sender}` : null;
    };
    expect(day('[25.12.25, 21:04:11] Jürgen: Hallo')).toBe('2025-12-25 21:04 Jürgen');
    expect(day('2025-12-25, 9:04 p.m. - ~ Sam: hi')).toBe('2025-12-25 21:04 Sam');
    expect(day('25/12/25, 9:04 p. m. - Ana: hola')).toBe('2025-12-25 21:04 Ana');
    expect(day('[2025/12/25 下午9:04:11] 小明: 你好')).toBe('2025-12-25 21:04 小明');
    expect(day('[٢٥/١٢/٢٠٢٥، ٢١:٠٤:١١] سامي: مرحبا')).toBe('2025-12-25 21:04 سامي');
    expect(parseWhatsApp('Dear diary,\nnothing happened')).toBeNull();
  });

  it('asks when the dates read both ways', () => {
    const text = '[01/02/25, 10:00:00] A: x\n[01/02/25, 10:01:00] B: y';
    expect(parseWhatsApp(text)!.orderSure).toBe(false);
    expect(parseWhatsApp(text, 'dmy')!.from).toBe('2025-02-01');
  });

  it('counts a group day only for people who wrote when you did', () => {
    const chat = parseWhatsApp(
      [
        '1/14/25, 10:00 - Me: hi all',
        '1/14/25, 10:01 - Ana: hey',
        '1/15/25, 10:00 - Ben: anyone?',
        '1/16/25, 10:00 - Me: yes',
      ].join('\n'),
    )!;
    const days = (who: string) =>
      chatDays(chat.messages, 'Me', who, { group: true }).map((d) => d.day);
    expect(days('Ana')).toEqual(['2025-01-14']);
    expect(days('Ben')).toEqual([]);
  });

  it('knows whose chat it is and which one is you', () => {
    expect(chatNameFromFile('WhatsApp Chat - Sam Lee.zip')).toBe('Sam Lee');
    expect(chatNameFromFile('WhatsApp Chat with Sam Lee (2).txt')).toBe('Sam Lee');
    expect(chatNameFromFile('_chat.txt')).toBeNull();
    const s = (...n: string[]) => n.map((name) => ({ name }));
    expect(guessOwner([{ name: 'Sam', senders: s('Sam', 'R') }])).toBe('R');
    expect(guessOwner([{ name: null, senders: s('Sam', 'R') }], 'r')).toBe('R');
    expect(
      guessOwner([
        { name: null, senders: s('Sam', 'R') },
        { name: null, senders: s('R', 'Al') },
      ]),
    ).toBe('R');
    expect(guessOwner([{ name: null, senders: s('Sam', 'R') }])).toBeNull();
  });

  it('refuses a damaged zip and one that unpacks too big', async () => {
    await expect(openZip(new Blob(['nope']))).rejects.toThrow(ZipError);
    const [chat] = await openZip(await zip(), 100);
    await expect(chat!.text()).rejects.toThrow(/too big/);
  });
});
