'use client';

import { useActionState, useEffect, useState } from 'react';
import type { NotificationSettings } from '@crm/core/shared';
import type { ActionState } from '@/server/actions';
import {
  saveEmailAction,
  saveScheduleAction,
  sendDigestNowAction,
  sendTestAction,
  sendTestEmailAction,
  subscribePushAction,
  unsubscribePushAction,
} from '@/server/notify/actions';
import { ErrorText, SubmitButton } from './forms';
import { buttonClass, inputClass, Label, quietButtonClass } from './ui';

/** The forms on Settings → Notifications. */

function Saved({ state, text = 'Saved.' }: { state: ActionState; text?: string }) {
  return state?.ok ? (
    <p className="text-sm text-emerald-700 dark:text-emerald-400">{text}</p>
  ) : null;
}

function Check({
  name,
  defaultChecked,
  children,
}: {
  name: string;
  defaultChecked: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-0.5" />
      <span>{children}</span>
    </label>
  );
}

const timeInput = (name: string, value: string) => (
  <input name={name} type="time" defaultValue={value} required className={inputClass} />
);

export function ScheduleForm({
  settings,
  zones,
}: {
  settings: NotificationSettings;
  zones: string[];
}) {
  const [state, run] = useActionState(saveScheduleAction, undefined);
  const s = settings;
  return (
    <form action={run} className="space-y-5">
      <div className="space-y-3">
        <Check name="digestEnabled" defaultChecked={s.digest.enabled}>
          <span className="font-medium">Morning digest.</span> One notification with who you’re due
          to catch up with, today’s reminders and birthdays coming up. Nothing is sent on a day with
          nothing in it.
        </Check>
        <div className="ml-6 max-w-40">
          <Label text="At">{timeInput('digestTime', s.digest.time)}</Label>
        </div>
      </div>
      <div className="space-y-3">
        <Check name="alertsEnabled" defaultChecked={s.alerts.enabled}>
          <span className="font-medium">Reminders and birthdays.</span> A separate notification for
          each reminder on the day it’s due, and for each birthday or date on the day (and on its
          “remind me before” day).
        </Check>
        <div className="ml-6 max-w-40">
          <Label text="At">{timeInput('alertsTime', s.alerts.time)}</Label>
        </div>
      </div>
      <Check name="meetingsEnabled" defaultChecked={s.meetings.enabled}>
        <span className="font-medium">After each meeting.</span> When a meeting on your calendar
        with people here ends, “How did it go?” Tap it to log the meeting with one tap, or say how
        it went. Needs the Mac app’s calendar sync. Meeting notes sent in by Zapier or a Shortcut
        get one too.
      </Check>
      <div className="space-y-3">
        <Check name="quietEnabled" defaultChecked={s.quiet.enabled}>
          <span className="font-medium">Quiet hours.</span> Phone and Mac notifications made in
          these hours wait until they end. Email isn’t held.
        </Check>
        <div className="ml-6 grid max-w-80 grid-cols-2 gap-3">
          <Label text="From">{timeInput('quietStart', s.quiet.start)}</Label>
          <Label text="Until">{timeInput('quietEnd', s.quiet.end)}</Label>
        </div>
      </div>
      <div className="max-w-80">
        <Label text="Time zone" hint="The times above are in this zone.">
          <select name="timeZone" defaultValue={s.timeZone} className={inputClass}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </Label>
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">Send them to</legend>
        <Check name="push" defaultChecked={s.channels.push}>
          Phones and browsers that turned notifications on (below)
        </Check>
        <Check name="mac" defaultChecked={s.channels.mac}>
          The Mac app, as macOS notifications
        </Check>
        <Check name="email" defaultChecked={s.channels.email}>
          Email (the digest only; set up below)
        </Check>
      </fieldset>
      <div className="flex items-center gap-3">
        <SubmitButton>Save</SubmitButton>
        <Saved state={state} />
      </div>
      <ErrorText state={state} />
    </form>
  );
}

function urlBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

type PushState =
  | { kind: 'checking' }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'off' }
  | { kind: 'denied' }
  | { kind: 'on'; endpoint: string };

/** Turn notifications on or off for the browser or phone this page is open on. */
export function ThisDevicePush({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<PushState>({ kind: 'checking' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const ua = navigator.userAgent;
      const ios = /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
      const standalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true;
      if (!window.isSecureContext) {
        return setState({
          kind: 'unsupported',
          reason:
            'Notifications need the https address (Tailscale). Open the CRM there, then turn them on.',
        });
      }
      if (ios && !standalone) {
        return setState({
          kind: 'unsupported',
          reason:
            'On iPhone and iPad, add the CRM to your Home Screen first: tap Share, then “Add to Home Screen”. Open it from the Home Screen and turn notifications on here.',
        });
      }
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        return setState({
          kind: 'unsupported',
          reason: 'This browser can’t receive notifications.',
        });
      }
      if (Notification.permission === 'denied') return setState({ kind: 'denied' });
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? { kind: 'on', endpoint: sub.endpoint } : { kind: 'off' });
    })().catch(() => setState({ kind: 'off' }));
  }, []);

  async function turnOn() {
    setBusy(true);
    setError(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setState(permission === 'denied' ? { kind: 'denied' } : { kind: 'off' });
        return;
      }
      const reg =
        (await navigator.serviceWorker.getRegistration()) ??
        (await navigator.serviceWorker.register('/sw.js', { scope: '/' }));
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToBytes(publicKey),
      });
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      const res = await subscribePushAction({ endpoint: json.endpoint, keys: json.keys });
      if (res?.error) throw new Error(res.error);
      setState({ kind: 'on', endpoint: sub.endpoint });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await unsubscribePushAction(sub.endpoint);
        await sub.unsubscribe();
      }
      setState({ kind: 'off' });
    } finally {
      setBusy(false);
    }
  }

  if (state.kind === 'checking') return <p className="text-sm text-neutral-500">Checking…</p>;
  if (state.kind === 'unsupported') {
    return (
      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        {state.reason}
      </p>
    );
  }
  if (state.kind === 'denied') {
    return (
      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        Notifications are blocked for this site. Allow them in the browser’s (or iPhone’s Settings →
        Notifications) settings, then reload this page.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {state.kind === 'on' ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-emerald-700 dark:text-emerald-400">
            On for this device.
          </span>
          <button type="button" onClick={turnOff} disabled={busy} className={quietButtonClass}>
            Turn off here
          </button>
        </div>
      ) : (
        <button type="button" onClick={turnOn} disabled={busy} className={buttonClass}>
          {busy ? 'Turning on…' : 'Turn on notifications on this device'}
        </button>
      )}
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ActionButton({
  action,
  children,
  pendingText,
  doneText,
}: {
  action: () => Promise<ActionState>;
  children: React.ReactNode;
  pendingText: string;
  doneText: string;
}) {
  const [state, run] = useActionState(async () => action(), undefined);
  return (
    <form action={run} className="space-y-2">
      <SubmitButton quiet pendingText={pendingText}>
        {children}
      </SubmitButton>
      <ErrorText state={state} />
      <Saved state={state} text={doneText} />
    </form>
  );
}

export function SendTestButton() {
  return (
    <ActionButton
      action={sendTestAction}
      pendingText="Sending…"
      doneText="Sent. It should arrive in a few seconds (the Mac app checks every 10 seconds)."
    >
      Send a test notification
    </ActionButton>
  );
}

export function SendDigestNowButton() {
  return (
    <ActionButton
      action={sendDigestNowAction}
      pendingText="Sending…"
      doneText="Today’s digest is on its way."
    >
      Send today’s digest now
    </ActionButton>
  );
}

export function SendTestEmailButton() {
  return (
    <ActionButton
      action={sendTestEmailAction}
      pendingText="Sending…"
      doneText="Sent. Check your inbox."
    >
      Send a test email
    </ActionButton>
  );
}

export function EmailForm({
  email,
  hasPassword,
}: {
  email: NotificationSettings['email'];
  hasPassword: boolean;
}) {
  const [state, run] = useActionState(saveEmailAction, undefined);
  const v = state?.values;
  return (
    <form action={run} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Label text="Send the digest to">
          <input name="to" type="email" defaultValue={v?.to ?? email.to} className={inputClass} />
        </Label>
        <Label text="From" hint="Leave empty to use the user name.">
          <input
            name="from"
            defaultValue={v?.from ?? email.from}
            placeholder="crm@example.com"
            className={inputClass}
          />
        </Label>
        <Label text="SMTP server" hint="e.g. smtp.fastmail.com, smtp.gmail.com">
          <input
            name="host"
            defaultValue={v?.host ?? email.host}
            spellCheck={false}
            className={inputClass}
          />
        </Label>
        <Label text="Port" hint="587 (STARTTLS) or 465 (TLS)">
          <input
            name="port"
            type="number"
            defaultValue={v?.port ?? email.port}
            className={inputClass}
          />
        </Label>
        <Label text="User name">
          <input
            name="user"
            defaultValue={v?.user ?? email.user}
            autoComplete="off"
            spellCheck={false}
            className={inputClass}
          />
        </Label>
        <Label
          text="Password"
          hint={
            hasPassword
              ? 'Saved. Leave empty to keep it.'
              : 'For Gmail and iCloud, an app password.'
          }
        >
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            className={inputClass}
          />
        </Label>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Check name="secure" defaultChecked={email.secure}>
          TLS from the start (port 465)
        </Check>
        {hasPassword ? (
          <Check name="clearPassword" defaultChecked={false}>
            Forget the saved password
          </Check>
        ) : null}
      </div>
      <div className="flex items-center gap-3">
        <SubmitButton>Save email settings</SubmitButton>
        <Saved state={state} />
      </div>
      <ErrorText state={state} />
    </form>
  );
}
