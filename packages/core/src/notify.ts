/**
 * Notifications: the settings, the clock maths (time zones, quiet hours) and
 * the words. No Node or database code here, so the settings page and the
 * tests can use it as is; sending lives in apps/web/src/server/notify.
 */

export interface NotificationSettings {
  /** IANA zone the times below are in, e.g. "America/New_York". */
  timeZone: string;
  /** One summary each morning: who's due, reminders, birthdays. */
  digest: { enabled: boolean; time: string };
  /** One notification per reminder due today and per birthday or date. */
  alerts: { enabled: boolean; time: string };
  /** "How did it go?" when a calendar meeting with people here ends. */
  meetings: { enabled: boolean };
  /** Push and Mac notifications made in these hours wait until they end. */
  quiet: { enabled: boolean; start: string; end: string };
  channels: { push: boolean; mac: boolean; email: boolean };
  email: EmailSettings;
}

export interface EmailSettings {
  /** Where the digest goes. */
  to: string;
  from: string;
  host: string;
  port: number;
  /** TLS from the start (port 465). Otherwise STARTTLS when offered. */
  secure: boolean;
  user: string;
  /** Encrypted with the app secret; never sent to the browser. */
  passwordEnc: string | null;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  timeZone: 'UTC',
  digest: { enabled: true, time: '08:00' },
  alerts: { enabled: true, time: '09:00' },
  meetings: { enabled: true },
  quiet: { enabled: true, start: '21:30', end: '07:30' },
  channels: { push: true, mac: true, email: false },
  email: { to: '', from: '', host: '', port: 587, secure: false, user: '', passwordEnc: null },
};

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "08:30" → 510 minutes after midnight, or null. */
export function parseTime(t: string): number | null {
  const m = TIME.exec(t.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Fill in anything missing or invalid from the defaults. */
export function normalizeNotificationSettings(
  raw: unknown,
  fallbackZone = 'UTC',
): NotificationSettings {
  const d = DEFAULT_NOTIFICATION_SETTINGS;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
  const time = (v: unknown, def: string) =>
    typeof v === 'string' && parseTime(v) !== null ? v : def;
  const str = (v: unknown, def: string) => (typeof v === 'string' ? v.trim() : def);
  const zone =
    typeof r.timeZone === 'string' && isValidTimeZone(r.timeZone)
      ? r.timeZone
      : isValidTimeZone(fallbackZone)
        ? fallbackZone
        : 'UTC';
  const e = (r.email ?? {}) as Record<string, any>;
  const port = Number(e.port);
  return {
    timeZone: zone,
    digest: {
      enabled: bool(r.digest?.enabled, d.digest.enabled),
      time: time(r.digest?.time, d.digest.time),
    },
    alerts: {
      enabled: bool(r.alerts?.enabled, d.alerts.enabled),
      time: time(r.alerts?.time, d.alerts.time),
    },
    meetings: { enabled: bool(r.meetings?.enabled, d.meetings.enabled) },
    quiet: {
      enabled: bool(r.quiet?.enabled, d.quiet.enabled),
      start: time(r.quiet?.start, d.quiet.start),
      end: time(r.quiet?.end, d.quiet.end),
    },
    channels: {
      push: bool(r.channels?.push, d.channels.push),
      mac: bool(r.channels?.mac, d.channels.mac),
      email: bool(r.channels?.email, d.channels.email),
    },
    email: {
      to: str(e.to, ''),
      from: str(e.from, ''),
      host: str(e.host, ''),
      port: Number.isInteger(port) && port > 0 && port < 65536 ? port : d.email.port,
      secure: bool(e.secure, d.email.secure),
      user: str(e.user, ''),
      passwordEnc: typeof e.passwordEnc === 'string' && e.passwordEnc ? e.passwordEnc : null,
    },
  };
}

/** The calendar day and minute of the day at `now` in `timeZone`. */
export function localClock(now: Date, timeZone: string): { day: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/** Is this minute of the day inside quiet hours? Start is inside, end is not. */
export function inQuietHours(minutes: number, quiet: NotificationSettings['quiet']): boolean {
  if (!quiet.enabled) return false;
  const s = parseTime(quiet.start);
  const e = parseTime(quiet.end);
  if (s === null || e === null || s === e) return false;
  return s < e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
}

/**
 * When something made at `now` may buzz: now, or the end of quiet hours.
 * Counted in minutes from the local clock, so it lands on the right minute
 * except across a daylight-saving change, where it can be an hour off.
 */
export function deliveryTime(now: Date, settings: NotificationSettings): Date {
  const { minutes } = localClock(now, settings.timeZone);
  if (!inQuietHours(minutes, settings.quiet)) return now;
  const end = parseTime(settings.quiet.end)!;
  const wait = (end - minutes + 1440) % 1440;
  const at = new Date(now.getTime() + wait * 60_000);
  at.setSeconds(0, 0);
  return at;
}

// ---- Words ----------------------------------------------------------------

export interface DigestInput {
  due: { id: string; name: string; dueInDays: number }[];
  reminders: {
    id: string;
    title: string;
    lateBy: number;
    person: { id?: string; name: string } | null;
  }[];
  dates: {
    kind: 'birthday' | 'anniversary' | 'other';
    label: string | null;
    daysAway: number;
    year: number | null;
    nextYear: number;
    person: { id: string; name: string; firstName: string };
  }[];
}

export interface DigestText {
  empty: boolean;
  /** Notification title. */
  title: string;
  /** One or two short lines for a push or Mac notification. */
  body: string;
  /**
   * Sections for the email. `refs` runs alongside `lines`: who or what each
   * line is about, for the buttons under it.
   */
  sections: {
    heading: string;
    lines: string[];
    refs?: { personId?: string; reminderId?: string }[];
  }[];
}

function list(names: string[], max = 3): string {
  if (names.length <= max) {
    return names.length <= 1
      ? (names[0] ?? '')
      : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  }
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function whenText(days: number): string {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

/** "Mia's birthday today (turns 30)", "Sam's work anniversary in 3 days". */
export function dateText(d: DigestInput['dates'][number]): string {
  const who = d.person.firstName || d.person.name;
  const what =
    d.kind === 'birthday'
      ? `${who}'s birthday`
      : d.kind === 'anniversary'
        ? `${who}'s ${d.label?.trim() || 'anniversary'}`
        : `${who}: ${d.label?.trim() || 'a date'}`;
  const age = d.year ? d.nextYear - d.year : null;
  const extra =
    age && age > 0 ? (d.kind === 'birthday' ? ` (turns ${age})` : ` (${plural(age, 'year')})`) : '';
  return `${what} ${whenText(d.daysAway)}${extra}`;
}

function reminderLine(r: DigestInput['reminders'][number]): string {
  const late = r.lateBy > 0 ? ` (${plural(r.lateBy, 'day')} late)` : '';
  return `${r.title}${r.person ? ` (${r.person.name})` : ''}${late}`;
}

function dueLine(p: DigestInput['due'][number]): string {
  if (p.dueInDays < 0) return `${p.name}, ${plural(-p.dueInDays, 'day')} overdue`;
  if (p.dueInDays === 0) return `${p.name}, due today`;
  return `${p.name}, due ${whenText(p.dueInDays)}`;
}

/** The morning digest's title, short body and email sections. */
export function digestText(input: DigestInput): DigestText {
  const sections: DigestText['sections'] = [];
  const bits: string[] = [];
  if (input.dates.length) {
    sections.push({
      heading: 'Coming up',
      lines: input.dates.map(dateText),
      refs: input.dates.map((d) => ({ personId: d.person.id })),
    });
    bits.push(
      dateText(input.dates[0]!) + (input.dates.length > 1 ? ` +${input.dates.length - 1}` : ''),
    );
  }
  if (input.reminders.length) {
    sections.push({
      heading: 'Reminders',
      lines: input.reminders.map(reminderLine),
      refs: input.reminders.map((r) => ({ reminderId: r.id, personId: r.person?.id })),
    });
    bits.push(
      input.reminders.length === 1
        ? `Reminder: ${input.reminders[0]!.title}`
        : plural(input.reminders.length, 'reminder'),
    );
  }
  if (input.due.length) {
    sections.unshift({
      heading: 'Catch up with',
      lines: input.due.map(dueLine),
      refs: input.due.map((p) => ({ personId: p.id })),
    });
    bits.unshift(`Catch up with ${list(input.due.map((p) => p.name))}`);
  }
  const empty = !sections.length;
  const title = empty
    ? 'Nothing due today'
    : input.due.length
      ? `${plural(input.due.length, 'person', 'people')} to catch up with`
      : input.reminders.length
        ? plural(input.reminders.length, 'reminder') + ' today'
        : 'Coming up';
  return {
    empty,
    title,
    body: empty ? 'Everyone is up to date.' : bits.join(' · '),
    sections,
  };
}

/** A reminder due today, as its own notification. */
export function reminderAlert(r: { title: string; person: { id: string; name: string } | null }): {
  title: string;
  body: string;
  url: string;
} {
  return {
    title: r.person ? `Reminder: ${r.person.name}` : 'Reminder',
    body: r.title,
    url: r.person ? `/people/${r.person.id}` : '/',
  };
}

/** A birthday or other date, as its own notification. */
export function dateAlert(d: DigestInput['dates'][number]): {
  title: string;
  body: string;
  url: string;
} {
  const text = dateText(d);
  return {
    title:
      d.kind === 'birthday'
        ? d.daysAway === 0
          ? 'Birthday today'
          : 'Birthday coming up'
        : 'Coming up',
    body: text.charAt(0).toUpperCase() + text.slice(1),
    url: `/people/${d.person.id}`,
  };
}

/** "iPhone", "Safari on Mac", "Chrome on Android", from a user agent. */
export function pushDeviceLabel(ua: string): string {
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return `${browser} on Android`;
  if (/Mac OS X|Macintosh/.test(ua)) return `${browser} on Mac`;
  if (/Windows/.test(ua)) return `${browser} on Windows`;
  if (/Linux/.test(ua)) return `${browser} on Linux`;
  return browser;
}
