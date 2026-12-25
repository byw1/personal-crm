'use client';

import { useMemo, useState, useTransition } from 'react';
import {
  chatDays,
  chatNameFromFile,
  guessOwner,
  isZip,
  openZip,
  parseWhatsApp,
  ZipError,
  type DateOrder,
  type WhatsAppChat,
} from '@crm/core/shared';
import { importChatsAction, matchPeopleAction, type HistoryOutcome } from '@/server/data-actions';
import type { ChatImport, MatchedPerson } from '@/server/model/history-import';
import { localDateOrder } from '@/lib/day-order';
import { HistoryDone } from './history-done';
import { PersonPicker } from './person-picker';
import { buttonClass, inputClass, linkButtonClass } from './ui';

interface Loaded {
  file: string;
  /** Who or which group it's with, from the file's name. */
  name: string | null;
  text: string;
  chat: WhatsAppChat;
}

/** What to do with one person in one chat. */
type Choice =
  | { kind: 'match' }
  | { kind: 'add' }
  | { kind: 'skip' }
  | { kind: 'other'; person: MatchedPerson | null };

const SINCE = [
  ['', 'All of it'],
  ['365', 'The last year'],
  ['90', 'The last 3 months'],
] as const;

/** Server actions take 25 MB; stop well short of it. */
const MAX_CHARS = 18_000_000;

const month = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

async function readChat(file: File): Promise<string> {
  if (!(await isZip(file))) return file.text();
  const texts = (await openZip(file)).filter((e) => /\.txt$/i.test(e.name));
  // The chat is called _chat.txt on an iPhone and after the person on Android.
  const pick =
    texts.find((e) => /(^|\/)(_chat|WhatsApp Chat with .*)\.txt$/i.test(e.name)) ??
    texts.sort((a, b) => b.size - a.size)[0];
  if (!pick) throw new ZipError('There’s no chat in that zip.');
  return pick.text();
}

const key = (chat: number, sender: string) => `${chat}\n${sender}`;

/** Pick exported chats, say who's who, log them. The files never leave the browser. */
export function WhatsAppImport({ ownerName }: { ownerName: string | null }) {
  const [chats, setChats] = useState<Loaded[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [order, setOrder] = useState<DateOrder | null>(null);
  const [matches, setMatches] = useState<Record<string, MatchedPerson | null>>({});
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [since, setSince] = useState('');
  const [words, setWords] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Extract<HistoryOutcome, { ok: true }> | null>(null);
  const [pending, start] = useTransition();

  const reset = () => {
    setChats([]);
    setMe(null);
    setOrder(null);
    setChoices({});
    setError(null);
    setDone(null);
  };

  function onFiles(files: File[]) {
    if (!files.length) return;
    setError(null);
    start(async () => {
      const read: Loaded[] = [];
      const bad: string[] = [];
      for (const f of files) {
        try {
          const text = await readChat(f);
          const chat = parseWhatsApp(text);
          if (chat) read.push({ file: f.name, name: chatNameFromFile(f.name), text, chat });
          else bad.push(`${f.name} isn’t a WhatsApp chat.`);
        } catch (err) {
          bad.push(`${f.name}: ${err instanceof ZipError ? err.message : 'it couldn’t be read.'}`);
        }
      }
      // One phone writes all its dates the same way, so a sure chat settles the rest.
      const sure = read.find((c) => c.chat.orderSure)?.chat.order ?? null;
      const use = sure ?? localDateOrder();
      const settled = read.map((c) =>
        c.chat.orderSure || c.chat.order === use
          ? c
          : { ...c, chat: parseWhatsApp(c.text, use) ?? c.chat },
      );
      const senders = [...new Set(settled.flatMap((c) => c.chat.senders.map((s) => s.name)))];
      const found = settled.length
        ? await matchPeopleAction(senders.map((name) => ({ name })))
        : [];
      setMatches(Object.fromEntries(senders.map((s, i) => [s, found[i] ?? null])));
      setMe(
        guessOwner(
          settled.map((c) => ({ name: c.name, senders: c.chat.senders })),
          ownerName,
        ),
      );
      setOrder(!sure && settled.length ? use : null);
      setChoices({});
      setChats(settled);
      setError(bad.join(' ') || null);
    });
  }

  function changeOrder(next: DateOrder) {
    setOrder(next);
    setChats((list) => list.map((c) => ({ ...c, chat: parseWhatsApp(c.text, next) ?? c.chat })));
  }

  const isGroup = (c: Loaded) => c.chat.senders.length > 2;
  const choiceFor = (i: number, sender: string): Choice =>
    choices[key(i, sender)] ??
    (matches[sender] ? { kind: 'match' } : isGroup(chats[i]!) ? { kind: 'skip' } : { kind: 'add' });

  const cutoff = useMemo(() => {
    if (!since) return null;
    const d = new Date();
    d.setDate(d.getDate() - Number(since));
    return d.toISOString().slice(0, 10);
  }, [since]);

  const plan = useMemo(() => {
    const out: ChatImport[] = [];
    if (!me) return out;
    chats.forEach((c, i) => {
      const group = isGroup(c);
      for (const s of c.chat.senders) {
        if (s.name === me) continue;
        const choice = choiceFor(i, s.name);
        const personId =
          choice.kind === 'match'
            ? matches[s.name]!.id
            : choice.kind === 'other'
              ? (choice.person?.id ?? null)
              : null;
        const addAs = choice.kind === 'add' ? s.name : null;
        if (!personId && !addAs) continue;
        const days = chatDays(c.chat.messages, me, s.name, {
          group,
          since: cutoff,
          transcript: words,
        });
        if (days.length)
          out.push({ personId, addAs, group: group ? (c.name ?? 'WhatsApp') : null, days });
      }
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chats, me, matches, choices, cutoff, words]);
  const days = plan.reduce((n, p) => n + p.days.length, 0);

  function run() {
    setError(null);
    if (JSON.stringify(plan).length > MAX_CHARS) {
      setError('That’s too much for one go. Pick fewer chats, or leave out what was said.');
      return;
    }
    start(async () => {
      const r = await importChatsAction(plan);
      if (r.ok) setDone(r);
      else setError(r.error);
    });
  }

  if (done) return <HistoryDone result={done} onReset={reset} />;

  const alert = error ? (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {error}
    </p>
  ) : null;

  if (!chats.length) {
    return (
      <div className="space-y-6">
        <label
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-neutral-300 p-10 text-center hover:border-neutral-500 dark:border-neutral-700 ${pending ? 'opacity-60' : ''}`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            onFiles([...e.dataTransfer.files]);
          }}
        >
          <span className="font-medium">
            {pending ? 'Reading…' : 'Choose exported chats (.zip or .txt)'}
          </span>
          <span className="mt-1 text-sm text-neutral-500">several at once is fine</span>
          <input
            type="file"
            multiple
            accept=".zip,.txt,application/zip,text/plain"
            className="sr-only"
            disabled={pending}
            onChange={(e) => {
              onFiles([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
        </label>
        {alert}
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
            <p className="font-medium">On an iPhone</p>
            <p className="mt-1 text-neutral-600 dark:text-neutral-400">
              Open the chat, tap the name at the top, scroll down to Export Chat, and pick Without
              Media. Save it to Files or AirDrop it to your Mac.
            </p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
            <p className="font-medium">On Android</p>
            <p className="mt-1 text-neutral-600 dark:text-neutral-400">
              Open the chat, tap ⋮ → More → Export chat, and pick Without media. Save it to Drive or
              send it to yourself.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const senders = [...new Set(chats.flatMap((c) => c.chat.senders.map((s) => s.name)))];

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="font-medium">Which one is you?</span>
          <select
            value={me ?? ''}
            onChange={(e) => setMe(e.target.value || null)}
            className={`${inputClass} mt-1`}
          >
            <option value="">Pick your name</option>
            {senders.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        {order ? (
          <label className="block text-sm">
            <span className="font-medium">Dates in these chats are written</span>
            <select
              value={order}
              onChange={(e) => changeOrder(e.target.value as DateOrder)}
              className={`${inputClass} mt-1`}
            >
              <option value="mdy">Month first (12/25)</option>
              <option value="dmy">Day first (25/12)</option>
            </select>
          </label>
        ) : null}
      </div>

      {me
        ? chats.map((c, i) => {
            const others = c.chat.senders.filter((s) => s.name !== me);
            return (
              <section
                key={i}
                aria-label={c.name ?? c.file}
                className="overflow-hidden rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
              >
                <p className="border-b border-neutral-200 px-4 py-2 text-xs text-neutral-500 dark:border-neutral-800">
                  {isGroup(c) ? `Group: ${c.name ?? c.file}` : (c.name ?? c.file)} ·{' '}
                  {c.chat.messages.length.toLocaleString()} messages · {month(c.chat.from)} to{' '}
                  {month(c.chat.to)}
                  {others.length === c.chat.senders.length
                    ? ' · you didn’t write in this one, so there’s nothing to log'
                    : ''}
                </p>
                <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {others.map((s) => {
                    const choice = choiceFor(i, s.name);
                    const match = matches[s.name];
                    const set = (v: Choice) =>
                      setChoices((prev) => ({ ...prev, [key(i, s.name)]: v }));
                    return (
                      <li
                        key={s.name}
                        className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5"
                      >
                        <div className="min-w-0 flex-1 basis-40">
                          <p className="truncate text-sm font-medium">{s.name}</p>
                          <p className="text-xs text-neutral-500">
                            {s.count.toLocaleString()} messages
                          </p>
                        </div>
                        <div className="w-full space-y-2 sm:w-64">
                          <select
                            aria-label={`Who ${s.name} is`}
                            value={choice.kind}
                            onChange={(e) => {
                              const kind = e.target.value as Choice['kind'];
                              set(kind === 'other' ? { kind, person: null } : { kind });
                            }}
                            className={inputClass}
                          >
                            {match ? <option value="match">{match.name}</option> : null}
                            <option value="add">Add as a new person</option>
                            <option value="other">Someone else here…</option>
                            <option value="skip">Leave out</option>
                          </select>
                          {choice.kind === 'other' ? (
                            <PersonPicker
                              name="person"
                              label={`Find ${s.name}`}
                              autoFocus
                              onChange={(p) => set({ kind: 'other', person: p[0] ?? null })}
                            />
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        : null}

      <div className="grid gap-4 rounded-xl border border-neutral-200 bg-white p-4 text-sm dark:border-neutral-800 dark:bg-neutral-900 sm:grid-cols-2">
        <label className="block">
          <span className="font-medium">How far back</span>
          <select
            value={since}
            onChange={(e) => setSince(e.target.value)}
            className={`${inputClass} mt-1`}
          >
            {SINCE.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-start gap-2 self-center">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={words}
            onChange={(e) => setWords(e.target.checked)}
          />
          <span>
            Keep what was said
            <span className="block text-xs text-neutral-500">
              Off: only how much you each wrote that day. On: the messages too, so you can search
              them.
            </span>
          </span>
        </label>
      </div>

      {alert}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={pending || !days} onClick={run} className={buttonClass}>
          {pending
            ? 'Working…'
            : `Log ${days.toLocaleString()} ${days === 1 ? 'day' : 'days'} of chat`}
        </button>
        <button type="button" onClick={reset} className={linkButtonClass}>
          Choose different chats
        </button>
      </div>
      <p className="text-xs text-neutral-500">
        One touch for each day you wrote, and one for each call. Importing a newer export later only
        adds what’s new.
      </p>
    </div>
  );
}
