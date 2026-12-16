'use client';

import { useState, useTransition } from 'react';
import type { PlanSettings } from '@/server/model/plan';
import type { TextSettings } from '@/server/model/outbox';
import type { ReplyOutcome, ReplySettings } from '@/server/notify/reply';
import {
  checkRepliesNowAction,
  previewReplyAction,
  savePlanSettingsAction,
  saveReplySettingsAction,
  saveTextSettingsAction,
} from '@/server/send-actions';
import { Label, Spinner, buttonClass, inputClass, quietButtonClass } from './ui';

/** The forms on Settings → Texts & plan. */

function Status({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <p
      role={msg.ok ? 'status' : 'alert'}
      className={`text-sm ${msg.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}
    >
      {msg.text}
    </p>
  );
}

export function TextSendingForm({ initial }: { initial: TextSettings }) {
  const [s, setS] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const r = await saveTextSettingsAction(s);
      setMsg(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: r.error });
      if (r.ok) setS(r.value);
    });
  return (
    <div className="space-y-4">
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={s.sendFromMac}
          onChange={(e) => setS({ ...s, sendFromMac: e.target.checked })}
        />
        <span>
          <span className="font-medium">Send texts from Messages on my Mac.</span> When you tap
          Send, the Mac app running the CRM sends the text through Messages (iMessage or SMS from
          your iPhone). The first time, macOS asks to let the app control Messages: allow it. When
          this is off, or the Mac app isn’t running, Send opens Messages on the device you’re using
          instead.
        </span>
      </label>
      <Label text="Seconds to undo before it goes" hint="Between 5 and 60.">
        <input
          type="number"
          min={5}
          max={60}
          className={`${inputClass} max-w-24`}
          value={s.undoSeconds}
          onChange={(e) => setS({ ...s, undoSeconds: Number(e.target.value) })}
        />
      </Label>
      <div className="flex items-center gap-3">
        <button type="button" className={buttonClass} onClick={save} disabled={pending}>
          Save
        </button>
        <Status msg={msg} />
      </div>
    </div>
  );
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function PlanSettingsForm({ initial }: { initial: PlanSettings }) {
  const [s, setS] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const r = await savePlanSettingsAction(s);
      setMsg(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: r.error });
      if (r.ok) setS(r.value);
    });
  return (
    <div className="space-y-4">
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={s.enabled}
          onChange={(e) => setS({ ...s, enabled: e.target.checked })}
        />
        <span>
          <span className="font-medium">Remind me to plan the week.</span> A notification when the
          plan is ready to look over, until you approve it.
        </span>
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <Label text="Day">
          <select
            className={inputClass}
            value={s.day}
            onChange={(e) => setS({ ...s, day: Number(e.target.value) })}
          >
            {DAYS.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </select>
        </Label>
        <Label text="Time">
          <input
            type="time"
            className={inputClass}
            value={s.time}
            onChange={(e) => setS({ ...s, time: e.target.value })}
          />
        </Label>
        <Label text="People a day, at most">
          <input
            type="number"
            min={1}
            max={10}
            className={inputClass}
            value={s.perDay}
            onChange={(e) => setS({ ...s, perDay: Number(e.target.value) })}
          />
        </Label>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" className={buttonClass} onClick={save} disabled={pending}>
          Save
        </button>
        <Status msg={msg} />
      </div>
    </div>
  );
}

export function ReplySettingsForm({
  initial,
  emailReady,
}: {
  initial: ReplySettings;
  emailReady: boolean;
}) {
  const [s, setS] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const r = await saveReplySettingsAction(s);
      setMsg(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: r.error });
      if (r.ok) setS(r.value);
    });
  const check = () =>
    start(async () => {
      const r = await checkRepliesNowAction();
      setMsg(
        r.ok
          ? {
              ok: true,
              text: r.value
                ? `Acted on ${r.value} ${r.value === 1 ? 'reply' : 'replies'}.`
                : 'Connected. No new replies.',
            }
          : { ok: false, text: r.error },
      );
    });
  return (
    <div className="space-y-4">
      {!emailReady ? (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          Set up the digest email first, in Settings → Notifications. Replies are read with the same
          login.
        </p>
      ) : null}
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={s.enabled}
          onChange={(e) => setS({ ...s, enabled: e.target.checked })}
        />
        <span>
          <span className="font-medium">Act on replies to the morning digest.</span> Answer the
          email with “called Sarah, snooze Tom 2 weeks” and the CRM does it, then replies with what
          it did. It only reads unread replies to the digest that come from your own address, and
          leaves the rest of your mail alone.
        </span>
      </label>
      <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
        <Label
          text="IMAP server"
          hint="Where your mail arrives, e.g. imap.gmail.com or imap.fastmail.com."
        >
          <input
            className={inputClass}
            value={s.imapHost}
            onChange={(e) => setS({ ...s, imapHost: e.target.value })}
            placeholder="imap.gmail.com"
          />
        </Label>
        <Label text="Port">
          <input
            type="number"
            className={inputClass}
            value={s.imapPort}
            onChange={(e) => setS({ ...s, imapPort: Number(e.target.value) })}
          />
        </Label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={s.imapSecure}
          onChange={(e) => setS({ ...s, imapSecure: e.target.checked })}
        />
        TLS (port 993)
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={buttonClass} onClick={save} disabled={pending}>
          Save
        </button>
        <button
          type="button"
          className={quietButtonClass}
          onClick={check}
          disabled={pending || !initial.enabled}
        >
          {pending ? <Spinner /> : null} Check for replies now
        </button>
        <Status msg={msg} />
      </div>
    </div>
  );
}

/** Type a reply and see what it would do, without doing it. */
export function ReplyTry() {
  const [text, setText] = useState('called Sarah, snooze Tom 2 weeks');
  const [out, setOut] = useState<ReplyOutcome[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-3">
      <textarea
        className={`${inputClass} min-h-20`}
        value={text}
        aria-label="A reply to try"
        onChange={(e) => setText(e.target.value)}
      />
      <button
        type="button"
        className={quietButtonClass}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await previewReplyAction(text);
            if (!r.ok) return setError(r.error);
            setError(null);
            setOut(r.value);
          })
        }
      >
        See what it would do
      </button>
      {error ? <p className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      {out ? (
        out.length ? (
          <ul className="space-y-1 text-sm" aria-label="What the reply would do">
            {out.map((o, i) => (
              <li key={i} className={o.ok ? '' : 'text-neutral-500'}>
                {o.ok ? '✓' : '–'} {o.message}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-500">Nothing in that to act on.</p>
        )
      ) : null}
    </div>
  );
}
