'use client';

import { useState, useTransition } from 'react';
import { giftReminderAction } from '@/server/network-actions';

/** "Remind me to get it": a reminder three days before the date (or today). */
export function GiftReminderButton({
  personId,
  title,
  dateOn,
}: {
  personId: string;
  title: string;
  dateOn: string;
}) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending || !!msg?.ok}
        className="text-sm font-medium text-accent-700 underline-offset-2 hover:underline disabled:opacity-60 dark:text-accent-400"
        onClick={() =>
          start(async () => {
            const r = await giftReminderAction(personId, title, dateOn);
            setMsg(
              r?.error
                ? { ok: false, text: r.error }
                : { ok: true, text: 'Added to your reminders.' },
            );
          })
        }
      >
        {msg?.ok ? 'Reminder added' : 'Remind me to get a gift'}
      </button>
      <span role="status" className="text-xs text-neutral-500">
        {msg && !msg.ok ? msg.text : ''}
      </span>
    </span>
  );
}
