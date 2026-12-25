import Link from 'next/link';
import { shortDay, timeAgo, todayIn } from '@crm/core';
import { Section, Tip, buttonClass, quietButtonClass } from '@/components/ui';
import { UndoButton } from '@/components/shell/toast';
import { db } from '@/server/db';
import { loopSettings } from '@/server/model/loop-settings';
import { cleanupFindings, lastCleanup } from '@/server/model/cleanup';
import { lastNightly } from '@/server/model/nightly';
import {
  archiveStaleAction,
  clearStaleRemindersAction,
  mergeCertainAction,
  runCleanupNowAction,
  runNightlyNowAction,
  saveLoopSettingsAction,
  undoCleanupAction,
} from '@/server/loop-actions';
import { requireUser } from '@/server/session';

export const metadata = { title: 'Daily loop' };
export const dynamic = 'force-dynamic';

const check = 'mt-0.5 h-4 w-4 rounded border-neutral-300 accent-accent-700';

/** Settings → Daily loop: the daily target, the nightly pass and its clean-up. */
export default async function LoopSettingsPage() {
  await requireUser();
  const d = db();
  const s = loopSettings(d);
  const now = new Date();
  const today = todayIn();
  const last = lastCleanup(d);
  const nightly = lastNightly(d);
  const found = cleanupFindings(d, now, today);
  return (
    <div className="space-y-6">
      <Section title="Daily loop">
        <form action={saveLoopSettingsAction} className="max-w-2xl space-y-4 text-sm">
          <label className="flex flex-wrap items-center gap-2">
            Aim for about
            <select
              name="perDay"
              defaultValue={s.perDay}
              className="rounded-[9px] border border-neutral-200 bg-white px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
            >
              {[1, 2, 3, 4, 5, 6, 8, 10, 15, 20].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            check-ins a day
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              name="autoEvenOut"
              defaultChecked={s.autoEvenOut}
              className={check}
            />
            <span>
              Even out the load by itself every night
              <span className="block text-xs text-neutral-500">
                Off: Today offers an “Even out” button when too many are due at once.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              name="findLoops"
              defaultChecked={s.findLoops}
              className={check}
            />
            <span>
              Catch open loops
              <span className="block text-xs text-neutral-500">
                Promises in your notes, like “I’ll send her the deck Friday”, show on Today until
                you turn them into a reminder. With AI on (Settings → AI → Open loops), Claude looks
                for subtler ones each night too.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              name="nightlyCleanup"
              defaultChecked={s.nightlyCleanup}
              className={check}
            />
            <span>
              Tidy up every night
              <span className="block text-xs text-neutral-500">
                One phone format, lowercase emails, no stray spaces in names, and no email or phone
                listed twice on the same person. You can undo the latest one below.
              </span>
            </span>
          </label>
          <button className={buttonClass}>Save</button>
        </form>
      </Section>

      <Section
        title="Nightly pass"
        action={
          <UndoButton
            action={runNightlyNowAction}
            className="text-xs text-neutral-500 hover:underline"
          >
            Run it now
          </UndoButton>
        }
      >
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Runs once a night after 3 a.m. on this Mac.{' '}
          {nightly ? (
            <>
              Last run {timeAgo(new Date(nightly.at))}:{' '}
              {[
                nightly.cleaned !== null ? `${nightly.cleaned} tidied` : null,
                `${nightly.loops + (nightly.aiLoops ?? 0)} open loops found`,
                nightly.evenedOut !== null ? `${nightly.evenedOut} check-ins spread out` : null,
              ]
                .filter(Boolean)
                .join(', ')}
              .{nightly.aiError ? ` Claude couldn’t help: ${nightly.aiError}` : ''}
            </>
          ) : (
            'It hasn’t run yet.'
          )}
        </p>
      </Section>

      <Section
        title="Clean-up"
        action={
          <UndoButton
            action={runCleanupNowAction}
            className="text-xs text-neutral-500 hover:underline"
          >
            Tidy up now
          </UndoButton>
        }
      >
        <div className="space-y-5 text-sm">
          <div data-testid="cleanup-last">
            {last ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="flex-1 text-neutral-600 dark:text-neutral-400">
                  Latest tidy-up {timeAgo(new Date(last.ranAt))}:{' '}
                  {last.changes.length === 0
                    ? 'nothing needed fixing.'
                    : `${last.counts.phones} phone${last.counts.phones === 1 ? '' : 's'} formatted, ${last.counts.emails} email${last.counts.emails === 1 ? '' : 's'} lowercased, ${last.counts.names} name${last.counts.names === 1 ? '' : 's'} trimmed, ${last.counts.repeats} repeated detail${last.counts.repeats === 1 ? '' : 's'} removed.`}
                  {last.undone ? ' (Undone.)' : ''}
                </p>
                {!last.undone && last.changes.length > 0 ? (
                  <UndoButton action={undoCleanupAction} className={quietButtonClass}>
                    Undo it
                  </UndoButton>
                ) : null}
              </div>
            ) : (
              <Tip tip="Nothing tidied yet. It runs tonight, or press “Tidy up now”." />
            )}
          </div>

          <div>
            <h3 className="font-medium">Certain duplicates</h3>
            {found.duplicates.length === 0 ? (
              <p className="text-neutral-500">
                None. (Same name and the same email or phone.){' '}
                <Link href="/people/duplicates" className="underline">
                  Look for possible ones
                </Link>
              </p>
            ) : (
              <ul className="mt-1 divide-y divide-neutral-100 dark:divide-neutral-800">
                {found.duplicates.map((x) => (
                  <li key={x.dropId} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="flex-1">
                      Two records for{' '}
                      <Link href={`/people/${x.keepId}`} className="font-medium hover:underline">
                        {x.name}
                      </Link>{' '}
                      <span className="text-neutral-500">({x.shared})</span>
                    </span>
                    <Link
                      href={`/people/merge?keep=${x.keepId}&drop=${x.dropId}`}
                      className="text-xs text-neutral-500 hover:underline"
                    >
                      Review
                    </Link>
                    <UndoButton
                      action={mergeCertainAction.bind(null, x.keepId, x.dropId)}
                      className={`${quietButtonClass} px-2.5 py-1 text-xs`}
                    >
                      Merge
                    </UndoButton>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <h3 className="font-medium">Never in touch, added over two years ago</h3>
            {found.stalePeople.length === 0 ? (
              <p className="text-neutral-500">None.</p>
            ) : (
              <>
                <p className="text-neutral-500">
                  {found.stalePeople
                    .slice(0, 12)
                    .map((p) => p.name)
                    .join(', ')}
                  {found.stalePeople.length > 12
                    ? ` and ${found.stalePeople.length - 12} more`
                    : ''}
                  . No circle, no notes, no touches.
                </p>
                <UndoButton
                  action={archiveStaleAction.bind(
                    null,
                    found.stalePeople.map((p) => p.id),
                  )}
                  className={`${quietButtonClass} mt-2`}
                >
                  Archive {found.stalePeople.length}
                </UndoButton>
              </>
            )}
          </div>

          <div>
            <h3 className="font-medium">Reminders more than 90 days late</h3>
            {found.staleReminders.length === 0 ? (
              <p className="text-neutral-500">None.</p>
            ) : (
              <>
                <ul className="text-neutral-500">
                  {found.staleReminders.slice(0, 8).map((r) => (
                    <li key={r.id}>
                      {r.title} <span className="text-xs">(due {shortDay(r.dueOn)})</span>
                    </li>
                  ))}
                  {found.staleReminders.length > 8 ? (
                    <li>and {found.staleReminders.length - 8} more</li>
                  ) : null}
                </ul>
                <UndoButton
                  action={clearStaleRemindersAction.bind(
                    null,
                    found.staleReminders.map((r) => r.id),
                  )}
                  className={`${quietButtonClass} mt-2`}
                >
                  Mark {found.staleReminders.length} done
                </UndoButton>
              </>
            )}
          </div>
        </div>
      </Section>
    </div>
  );
}
