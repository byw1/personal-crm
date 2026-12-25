/**
 * Reads a WhatsApp "Export chat" file. iPhones write
 * `[12/25/26, 3:04:05 PM] Sam: hello` and Android phones
 * `25/12/2026, 15:04 - Sam: hello`, with the date the way the phone's region
 * writes it. Everything is read in the browser; only what the owner picks is
 * sent on.
 */
import { fullYear, guessDateOrder, isoDate, type DateOrder } from './day-guess.js';

export interface ChatMessage {
  /** `YYYY-MM-DD`, in the phone's time zone. */
  day: string;
  /** `HH:MM`. */
  time: string;
  sender: string;
  text: string;
  /** `missed`: a call nobody answered. */
  kind: 'text' | 'media' | 'call' | 'missed';
  video?: boolean;
  /** Talk time in minutes, when the export says. */
  minutes?: number;
}

export interface WhatsAppChat {
  messages: ChatMessage[];
  /** Everyone who wrote something, most messages first. */
  senders: { name: string; count: number }[];
  order: DateOrder;
  /** False when every date reads both ways, so the owner should confirm. */
  orderSure: boolean;
  from: string;
  to: string;
}

const MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const SPACES = /[\u00a0\u202f\u2009]/g;
const digits = (s: string) =>
  s
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x6f0));

const DATE = String.raw`(\d{1,4})[./-]\s?(\d{1,2})[./-]\s?(\d{1,4})\.?`;
const TIME = String.raw`(上午|下午|오전|오후|午前|午後)?\s?(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s?([ap]\.?\s?m\b\.?)?`;
const IOS = new RegExp(String.raw`^\[${DATE}[,،]?\s+${TIME}\]\s?(.*)$`, 'i');
const ANDROID = new RegExp(String.raw`^${DATE}[,،]?\s+${TIME}\s+[-–]\s(.*)$`, 'i');

const NOTICE =
  /end-to-end encrypted|(created|changed|left|joined|added|removed) (this |the |using |your |to |by |from )?(group|community|you|subject|icon|settings|invite)|security code|disappearing messages|you deleted this message|this message was deleted|business account|is a contact\b/i;

interface Raw {
  a: number;
  b: number;
  c: number;
  time: string;
  sender: string;
  text: string;
  marked: boolean;
}

function kindOf(text: string): Pick<ChatMessage, 'kind' | 'video' | 'minutes'> {
  const call = text.match(/^(missed |silenced )?(voice|video) call\b(.*)$/is);
  // "Video call me later" is a message; the app writes nothing, a comma or a dot after "call".
  if (call && /^\s*($|[,.·•(<])/.test(call[3]!)) {
    const video = call[2]!.toLowerCase() === 'video';
    const rest = call[3]!;
    if (call[1] || /no answer|declined|not answered/i.test(rest)) return { kind: 'missed', video };
    const h = Number(rest.match(/(\d+)\s*(?:h|hr|hour)/i)?.[1] ?? 0);
    const m = Number(rest.match(/(\d+)\s*(?:m|min)/i)?.[1] ?? 0);
    const some = h || m || /\d+\s*(?:s|sec)/i.test(rest);
    return some
      ? { kind: 'call', video, minutes: Math.max(1, h * 60 + m) }
      : { kind: 'call', video };
  }
  if (
    /^<[^<>]+>$/.test(text) ||
    /^(image|video|audio|sticker|gif|document|contact card|video note)\b.*omitted$/i.test(text)
  )
    return { kind: 'media' };
  if (/^<attached: .+>$/i.test(text) || /\(file attached\)$/im.test(text)) return { kind: 'media' };
  return { kind: 'text' };
}

/** Read one exported chat. Null when it isn't one. */
export function parseWhatsApp(text: string, order?: DateOrder): WhatsAppChat | null {
  const raws: Raw[] = [];
  let current: Raw | null = null;
  for (const line of text.split(/\r\n|\n|\r/)) {
    const clean = line.replace(MARKS, '').replace(SPACES, ' ');
    const ascii = digits(clean.slice(0, 60)) + clean.slice(60);
    const m = ascii.match(IOS) ?? ascii.match(ANDROID);
    if (!m) {
      if (current) current.text += `\n${clean}`;
      continue;
    }
    // The match ran on the line with its digits made plain, which keeps every length.
    const rest = m[8]!;
    const colon = rest.indexOf(': ');
    const cut = colon > 0 ? colon : rest.endsWith(':') ? rest.length - 1 : -1;
    if (cut < 1) {
      current = null; // "Sam joined using this group's invite link": nobody wrote it
      continue;
    }
    let h = Number(m[5]);
    const half = m[4] ?? m[7];
    if (half) h = (h % 12) + (/^p|下午|오후|午後/i.test(half) ? 12 : 0);
    if (h > 23 || Number(m[6]) > 59) continue;
    current = {
      a: Number(m[1]),
      b: Number(m[2]),
      c: Number(m[3]),
      time: `${String(h).padStart(2, '0')}:${m[6]}`,
      // Someone not in the phone's contacts is written "~ Sam".
      sender: rest.slice(0, cut).replace(/^~\s*/, '').trim(),
      text: rest.slice(cut + 1).trim(),
      // iPhones put an invisible mark before what the app wrote, not the person.
      marked: /[:：]\s*\u200e/.test(line),
    };
    raws.push(current);
  }
  if (raws.length === 0) return null;

  const yearFirst = raws[0]!.a > 31;
  const guessed = yearFirst
    ? 'mdy'
    : guessDateOrder(
        raws.map((r) => `${r.a}/${r.b}/${r.c}`),
        { sorted: true },
      );
  const use = order ?? guessed ?? 'mdy';
  const messages: ChatMessage[] = [];
  raws.forEach((r, i) => {
    const day = yearFirst
      ? isoDate(r.a, r.b, r.c)
      : use === 'mdy'
        ? isoDate(fullYear(r.c), r.a, r.b)
        : isoDate(fullYear(r.c), r.b, r.a);
    if (!day || !r.sender) return;
    const body = r.text.trim();
    const k = kindOf(body);
    if (k.kind === 'text') {
      if (/^(you deleted this message|this message was deleted)\.?$/i.test(body)) return;
      // Marked text that isn't a photo or a call is a notice; the first line always is one.
      if (r.marked && (i === 0 || NOTICE.test(body))) return;
      if (r.marked) k.kind = 'media';
    }
    messages.push({ day, time: r.time, sender: r.sender, text: body, ...k });
  });
  if (messages.length === 0) return null;
  const counts = new Map<string, number>();
  let from = messages[0]!.day;
  let to = from;
  for (const m of messages) {
    counts.set(m.sender, (counts.get(m.sender) ?? 0) + 1);
    if (m.day < from) from = m.day;
    if (m.day > to) to = m.day;
  }
  return {
    messages,
    senders: [...counts]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
    order: use,
    orderSure: guessed !== null,
    from,
    to,
  };
}

/** Who or what a chat is with, from its file name: "WhatsApp Chat with Sam Lee.txt" → "Sam Lee". */
export function chatNameFromFile(file: string): string | null {
  const base = file
    .split('/')
    .pop()!
    .replace(/\.(zip|txt)$/i, '')
    .replace(/\s*\(\d+\)$/, '')
    .replace(MARKS, '')
    .normalize('NFC');
  const m = base.match(/^WhatsApp[ _]Chat(?:[ _](?:with|-)[ _]|[ _]?-[ _]?)(.+)$/i);
  return m ? m[1]!.trim() : null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Which sender is the owner, across every chat picked at once: the one the
 * file isn't named after, the one in all of them, or the owner's own name.
 * Null when it takes a person to say.
 */
export function guessOwner(
  chats: { name: string | null; senders: { name: string }[] }[],
  ownerName?: string | null,
): string | null {
  for (const c of chats) {
    if (c.senders.length !== 2 || !c.name) continue;
    const others = c.senders.filter((s) => !same(s.name, c.name!));
    if (others.length === 1) return others[0]!.name;
  }
  const all = chats[0]?.senders.map((s) => s.name) ?? [];
  if (ownerName) {
    const mine = all.find((n) => same(n, ownerName));
    if (mine) return mine;
  }
  if (chats.length > 1) {
    const shared = all.filter((n) => chats.every((c) => c.senders.some((s) => s.name === n)));
    if (shared.length === 1) return shared[0]!;
  }
  return null;
}

/** One day of a chat with one person, ready to log. */
export interface ChatDay {
  day: string;
  /** When you first wrote that day, `HH:MM`. */
  time: string;
  sent: number;
  received: number;
  calls: { time: string; video: boolean; minutes: number | null }[];
  /** The conversation, when asked for. */
  transcript: string | null;
}

export const MAX_TRANSCRIPT = 4000;

/**
 * A chat's days with one person: how much each of you wrote, and the calls.
 * As with Messages, a day only counts once you wrote something or a call
 * connected; a day only they wrote isn't you being in touch. In a group, a
 * day counts for each person who wrote on a day you did.
 */
export function chatDays(
  messages: ChatMessage[],
  me: string,
  them: string,
  opts: { transcript?: boolean; since?: string | null; group?: boolean } = {},
): ChatDay[] {
  const days = new Map<string, ChatDay & { lines: string[]; size: number }>();
  for (const m of messages) {
    const mine = m.sender === me;
    if (!mine && m.sender !== them) continue;
    if (opts.since && m.day < opts.since) continue;
    let d = days.get(m.day);
    if (!d) {
      d = {
        day: m.day,
        time: '',
        sent: 0,
        received: 0,
        calls: [],
        transcript: null,
        lines: [],
        size: 0,
      };
      days.set(m.day, d);
    }
    if (m.kind === 'missed') continue;
    if (m.kind === 'call') {
      if (opts.group) continue; // no telling who was on it
      d.calls.push({ time: m.time, video: !!m.video, minutes: m.minutes ?? null });
      continue;
    }
    if (mine) {
      d.sent++;
      if (!d.time) d.time = m.time;
    } else d.received++;
    if (opts.transcript && d.size < MAX_TRANSCRIPT) {
      const line = `${mine ? 'You' : them.split(/\s+/)[0]}: ${m.kind === 'media' ? '(photo or file)' : m.text}`;
      d.lines.push(line);
      d.size += line.length + 2;
    }
  }
  return [...days.values()]
    .filter((d) => (opts.group ? d.sent > 0 && d.received > 0 : d.sent > 0 || d.calls.length > 0))
    .map(({ lines, size: _size, ...d }) => {
      const t = lines.join('\n\n');
      return {
        ...d,
        time: d.time || d.calls[0]?.time || '12:00',
        transcript:
          opts.transcript && d.sent && t
            ? t.length > MAX_TRANSCRIPT
              ? `${t.slice(0, MAX_TRANSCRIPT - 1)}…`
              : t
            : null,
      };
    });
}
