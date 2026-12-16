'use client';

import Link from 'next/link';
import { dismissMeetingAction, logMeetingAction } from '@/server/debrief-actions';
import { UndoButton } from './shell/toast';
import { buttonClass, quietButtonClass } from './ui';

const small = `${quietButtonClass} !px-2.5 !py-1 !text-xs`;
const primary = `${buttonClass} !px-2.5 !py-1 !text-xs`;

export interface TodayMeeting {
  id: string;
  kind: 'meeting' | 'transcript';
  title: string;
  end: string | null;
  names: string[];
}

function ago(iso: string | null) {
  if (!iso) return '';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 60) return `${Math.max(1, mins)} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return new Date(iso).toLocaleDateString('en-US', { weekday: 'short' });
}

/**
 * Today's "How did it go?": meetings that just ended with people here, and
 * meeting notes waiting to be sorted. One tap logs it; Debrief says more.
 */
export function MeetingsToDebrief({ meetings }: { meetings: TodayMeeting[] }) {
  return (
    <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
      {meetings.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">
              {m.kind === 'transcript' ? 'Notes: ' : ''}
              {m.title}
            </p>
            <p className="truncate text-xs text-neutral-500">
              {[m.names.join(', '), m.kind === 'meeting' ? ago(m.end) : null]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Link href={`/debrief?meeting=${m.id}`} className={primary}>
              {m.kind === 'transcript' ? 'Sort notes' : 'How did it go?'}
            </Link>
            {m.kind === 'meeting' ? (
              <UndoButton action={() => logMeetingAction(m.id)} className={small}>
                Just log it
              </UndoButton>
            ) : null}
            <UndoButton
              action={() => dismissMeetingAction(m.id)}
              className={small}
              label={m.kind === 'meeting' ? 'Didn’t happen' : 'Dismiss'}
            >
              ✕
            </UndoButton>
          </div>
        </li>
      ))}
    </ul>
  );
}
