'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  aiFollowUpDraftAction,
  completeFollowUpAction,
  stopFollowUpsAction,
} from '@/server/intake-actions';
import type { FollowUpItem } from '@/server/model/intake';
import { useTextDraft } from './drafts';
import { useToast } from './shell/toast';
import { Spinner, accentButtonClass, inputClass, linkButtonClass, quietButtonClass } from './ui';

const isApple = () =>
  typeof navigator !== 'undefined' && /iPhone|iPad|Macintosh/.test(navigator.userAgent);

function smsHref(phone: string, body: string) {
  const to = phone.replace(/[^\d+]/g, '');
  // iOS and macOS Messages read `&body=`; everyone else reads `?body=`.
  return `sms:${to}${isApple() ? '&' : '?'}body=${encodeURIComponent(body)}`;
}

function mailHref(email: string, body: string, subject: string) {
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function lateLabel(lateBy: number) {
  if (lateBy === 0) return 'Due today';
  if (lateBy > 0) return `${lateBy} day${lateBy === 1 ? '' : 's'} late`;
  const n = -lateBy;
  return n === 1 ? 'Tomorrow' : `In ${n} days`;
}

/**
 * One follow-up with its draft. Nothing is sent from here: you open the
 * draft in Messages or Mail (or copy it), send it yourself, then mark it sent,
 * which logs the touch.
 */
export function FollowUpCard({ item, ai }: { item: FollowUpItem; ai: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [text, setText] = useState(item.draft);
  const [via, setVia] = useState<'text' | 'email'>(item.phone || !item.email ? 'text' : 'email');
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [drafting, startDraft] = useTransition();
  const [pending, start] = useTransition();
  const [gone, setGone] = useState(false);
  const kept = useTextDraft(
    `followup:${item.reminderId}`,
    `Follow-up to ${item.person.name}`,
    item.draft,
    text,
    setText,
  );
  if (gone) return null;

  const finish = (sent: boolean) =>
    start(async () => {
      setError(null);
      const res = await completeFollowUpAction(
        item.reminderId,
        sent ? { kind: via, body: text } : null,
      );
      if (!res.ok) {
        setError(res.error);
        return;
      }
      kept.clear();
      setGone(true);
      toast.show({
        message: sent
          ? `Logged your ${via === 'text' ? 'text' : 'email'} to ${item.person.name}.`
          : 'Skipped.',
        undo: null,
      });
      router.refresh();
    });

  return (
    <li className="space-y-2.5 py-4 first:pt-1 last:pb-1" data-nav-item>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <Link
            href={`/people/${item.person.id}`}
            className="font-medium underline-offset-2 hover:underline"
          >
            {item.person.name}
          </Link>
          <span className="text-sm text-neutral-500">
            {' '}
            · {item.stepLabel}
            {item.event ? ` · ${item.event.name}` : ''}
          </span>
        </div>
        <span
          className={`text-xs ${item.lateBy > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-neutral-500'}`}
        >
          {lateLabel(item.lateBy)}
        </span>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        aria-label={`Draft for ${item.person.name}`}
        className={inputClass}
      />
      {kept.banner}
      <div className="flex flex-wrap items-center gap-2">
        {item.phone ? (
          <a
            href={smsHref(item.phone, text)}
            onClick={() => {
              setVia('text');
              setOpened(true);
            }}
            className={quietButtonClass}
          >
            Open in Messages
          </a>
        ) : null}
        {item.email ? (
          <a
            href={mailHref(
              item.email,
              text,
              item.step === 'thanks' ? 'Great meeting you' : 'Catching up',
            )}
            onClick={() => {
              setVia('email');
              setOpened(true);
            }}
            className={quietButtonClass}
          >
            Email
          </a>
        ) : null}
        <button
          type="button"
          className={quietButtonClass}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setOpened(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              setError('Couldn’t copy. Select the text and copy it instead.');
            }
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
        {ai ? (
          <button
            type="button"
            disabled={drafting}
            className={linkButtonClass}
            onClick={() =>
              startDraft(async () => {
                setError(null);
                const res = await aiFollowUpDraftAction(item.reminderId);
                if (res.ok) setText(res.value);
                else setError(res.error);
              })
            }
          >
            {drafting ? 'Writing…' : '✨ Write with Claude'}
          </button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={pending || !text.trim()}
          onClick={() => finish(true)}
          className={opened ? accentButtonClass : quietButtonClass}
        >
          {pending ? <Spinner /> : null} Mark as sent
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => finish(false)}
          className={linkButtonClass}
        >
          Skip this one
        </button>
        {!item.phone && !item.email ? (
          <span className="text-xs text-neutral-500">
            No phone or email on file.{' '}
            <Link href={`/people/${item.person.id}`} className="underline">
              Add one
            </Link>
          </span>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
          {error}
        </p>
      ) : null}
    </li>
  );
}

/** Stop the rest of someone's sequence (you're already talking, or it's not needed). */
export function StopFollowUpsButton({ personId, name }: { personId: string; name: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      className={linkButtonClass}
      onClick={() =>
        start(async () => {
          const res = await stopFollowUpsAction(personId);
          toast.show({
            message: res.ok ? `Stopped follow-ups for ${name}.` : res.error,
            undo: null,
          });
          router.refresh();
        })
      }
    >
      Stop
    </button>
  );
}
