import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ageOn,
  contactHref,
  dayText,
  formatDate,
  formatDaysAway,
  formatPhone,
  formatTime,
  formatMonthDay,
  formatPartialDate,
  initials,
  RELATIONSHIP_LABELS,
  timeAgo,
  type ContactKind,
  todayIn,
} from '@crm/core';
import {
  completeTalkingPoint,
  deleteTouch,
  endPosition,
  removeContact,
  removeDate,
  removePosition,
  removeRelationship,
  removeTalkingPoint,
  restorePerson,
  archivePerson,
  setPrivate,
  setStarred,
  trashPerson,
} from '@/server/actions';
import { allCircles, companyOptions, getPerson, type TimelineItem } from '@/server/people';
import {
  AddReminderForm,
  CirclePicker,
  LogTouchButtons,
  PersonSnooze,
  ReminderList,
} from '@/components/check-in';
import {
  AddContact,
  AddDate,
  AddPosition,
  AddRelationship,
  LogTouchForm,
  TalkingPointForm,
} from '@/components/forms';
import { NoteForm } from '@/components/note-form';
import { Markdown } from '@/components/markdown';
import { Sparkline } from '@/components/charts';
import { db } from '@/server/db';
import { getPersonStats, type PersonStats } from '@/server/model/insights';
import { photosForPerson, type PersonPhotos } from '@/server/model/photos';
import { AskClaude } from '@/components/ask-claude';
import { claudeReach } from '@/server/claude-reach';
import { promptText } from '@/lib/claude-prompts';
import { cadenceSuggestions } from '@/server/model/cadence-fit';
import { defaultLoopDay, listOpenLoops, scanOpenLoops } from '@/server/model/loops';
import { loopSettings } from '@/server/model/loop-settings';
import { CadenceFitNudge, OpenLoops, type CadenceFitView } from '@/components/smart-loop';
import { PersonFields } from '@/components/fields';
import { fieldsForPerson } from '@/server/model/fields';
import { FilesCard } from '@/components/files';
import { filesForNotes, filesForPerson, type FileInfo } from '@/server/model/files';
import { NoteCard } from '@/components/note-card';
import { JobChangeBanner, PersonEmail } from '@/components/person-email';
import { commsContactFor } from '@/server/comms/sync';
import { commsState } from '@/server/comms/settings';
import { PageCommands } from '@/components/commands/page-commands';
import { UndoButton } from '@/components/shell/toast';
import type { UndoResult } from '@/lib/undo';
import {
  Avatar,
  Empty,
  HealthDot,
  PersonLink,
  Section,
  Tag,
  quietButtonClass,
  linkButtonClass,
} from '@/components/ui';
import { requireUser } from '@/server/session';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const data = getPerson((await params).id);
  return { title: data?.name ?? 'Not found' };
}

const TOUCH_VERB: Record<string, string> = {
  meet: 'Met',
  call: 'Called',
  text: 'Texted',
  video: 'Video call',
  email: 'Emailed',
  social: 'Social',
  other: 'Touched base',
};

/** Tiny "×" button that deletes at once and offers Undo. */
function Remove({ action, label }: { action: () => Promise<UndoResult>; label: string }) {
  return (
    <UndoButton
      action={action}
      label={label}
      className="-my-2 px-2 py-2 text-neutral-500 dark:text-neutral-400 hover:text-red-600 sm:my-0 sm:px-1 sm:py-0"
    >
      ×
    </UndoButton>
  );
}

export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const data = getPerson(id);
  if (!data) notFound();
  const { person: p, health } = data;
  const current = data.jobs.find((j) => !j.position.endedOn);
  const localTime = p.timeZone ? safeLocalTime(p.timeZone) : null;
  const place = [p.city, p.region, p.country].filter(Boolean).join(', ');
  const snoozedUntil = p.snoozedUntil && p.snoozedUntil > new Date() ? dayOf(p.snoozedUntil) : null;

  const who = p.nickname || p.firstName;
  const stats = getPersonStats(db(), id, data.cadence, new Date());
  const photos = photosForPerson(db(), id);
  const claude = claudeReach();
  const askAbout = { person: [p.firstName, p.lastName].filter(Boolean).join(' ') };
  const now = new Date();
  const today = todayIn();
  const findLoops = loopSettings(db()).findLoops;
  if (findLoops) {
    try {
      scanOpenLoops(db(), now, today);
    } catch (err) {
      console.error('[loops] scan failed:', err);
    }
  }
  const loops = findLoops ? listOpenLoops(db(), { personId: id }) : [];
  const fit = cadenceSuggestions(db(), now, id)[0] ?? null;
  const files = filesForPerson(db(), id);
  const noteFiles = filesForNotes(db(), [
    ...data.pinned.map((n) => n.id),
    ...data.timeline.filter((i) => i.type === 'note').map((i) => i.id),
  ]);
  const phone = data.contacts.find((c) => c.kind === 'phone')?.value ?? null;
  const commsBase = commsState(db()).commsUrl;
  const commsContact = commsBase ? commsContactFor(db(), id) : null;
  return (
    <div className="space-y-6">
      <PageCommands
        id="person"
        recent={{
          href: `/people/${id}`,
          title: data.name,
          subtitle: current ? current.company.name : place || null,
        }}
        commands={[
          { id: 'touch', title: `Log a touch with ${who}`, shortcut: 'l', focus: '#log-touch' },
          {
            id: 'note',
            title: `Add a note about ${who}`,
            shortcut: 'n',
            focus: '#note-form textarea',
          },
          {
            id: 'talk',
            title: 'Add something to talk about next time',
            shortcut: 't',
            focus: '#talk-next input:not([type=hidden])',
          },
          { id: 'edit', title: `Edit ${data.name}`, shortcut: 'e', href: `/people/${id}/edit` },
          {
            id: 'network',
            title: `See ${who}’s network`,
            keywords: ['graph', 'connections', 'intro', 'who knows'],
            href: `/network?focus=${id}`,
          },
          {
            id: 'star',
            title: p.starred ? `Unstar ${who}` : `Star ${who}`,
            shortcut: 's',
            action: setStarred.bind(null, id, !p.starred),
          },
          {
            id: 'private',
            title: p.private ? `Stop hiding ${who} from keys` : `Make ${who} private`,
            keywords: ['hide', 'private', 'api', 'claude', 'key'],
            action: setPrivate.bind(null, id, !p.private),
          },
          {
            id: 'trash',
            title: `Move ${data.name} to the trash`,
            keywords: ['delete', 'remove'],
            action: trashPerson.bind(null, id),
            then: '/people',
          },
        ]}
      />
      {p.deletedAt || p.archivedAt ? (
        <div className="flex items-center justify-between rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <span>{p.deletedAt ? 'In the trash.' : 'Archived: hidden from lists.'}</span>
          <form
            action={
              p.deletedAt ? restorePerson.bind(null, id) : archivePerson.bind(null, id, false)
            }
          >
            <button className="font-medium underline">Restore</button>
          </form>
        </div>
      ) : null}

      <JobChangeBanner personId={id} who={who} />

      {/* Summary at the top (item 21) */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <Avatar initials={initials(p)} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{data.name}</h1>
            {p.nickname ? <span className="text-neutral-500">“{p.nickname}”</span> : null}
            <form action={setStarred.bind(null, id, !p.starred)}>
              <button
                aria-label={p.starred ? 'Unstar' : 'Star'}
                title={p.starred ? 'Unstar' : 'Star'}
                className={`text-lg leading-none ${p.starred ? 'text-amber-500' : 'text-neutral-300 hover:text-amber-500'}`}
              >
                ★
              </button>
            </form>
            <form action={setPrivate.bind(null, id, !p.private)}>
              <button
                aria-pressed={p.private}
                title={
                  p.private
                    ? 'API keys, Claude, webhooks and Comms can’t see them. Click to stop hiding them.'
                    : 'Hide them from API keys, Claude, webhooks and Comms'
                }
                className={`rounded-full border px-2 py-0.5 text-xs ${
                  p.private
                    ? 'border-neutral-400 bg-neutral-200 font-medium text-neutral-900 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100'
                    : 'border-transparent text-neutral-500 hover:border-neutral-300 dark:text-neutral-400 dark:hover:border-neutral-700'
                }`}
              >
                {p.private ? 'Private' : 'Make private'}
              </button>
            </form>
          </div>
          <p className="mt-0.5 text-neutral-600 dark:text-neutral-400">
            {current ? (
              <>
                {current.position.title ? `${current.position.title} at ` : ''}
                <Link href={`/companies/${current.company.id}`} className="hover:underline">
                  {current.company.name}
                </Link>
              </>
            ) : null}
            {current && place ? ' · ' : ''}
            {place ? (
              <Link
                href={`/people?city=${encodeURIComponent(p.city ?? '')}`}
                className="hover:underline"
              >
                {place}
              </Link>
            ) : null}
            {localTime ? (
              <span className="text-neutral-500 dark:text-neutral-400"> · {localTime} there</span>
            ) : null}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <CirclePicker
              personId={id}
              circleId={p.circleId}
              circles={allCircles().map((c) => ({
                id: c.id,
                name: c.name,
                cadenceDays: c.cadenceDays,
              }))}
            />
            <span className="inline-flex items-center gap-1.5 text-neutral-500">
              <HealthDot health={health.health} />
              {p.lastTouchAt ? `Last in touch ${timeAgo(p.lastTouchAt)}` : 'No touches logged yet'}
              {data.cadence && health.dueInDays !== null
                ? health.dueInDays <= 0
                  ? ' · due now'
                  : ` · next ${formatDaysAway(health.dueInDays)}`
                : ''}
            </span>
            {data.tags.map((t) => (
              <Link key={t.id} href={`/people?tag=${t.id}`}>
                <Tag name={t.name} />
              </Link>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <LogTouchButtons personId={id} />
            <Link
              href={`/debrief?person=${id}`}
              prefetch={false}
              aria-label={`Debrief with ${who}`}
              className="rounded-full border border-neutral-300 px-3 py-1 text-sm text-neutral-600 transition-colors hover:border-neutral-400 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              <span aria-hidden>🎙 </span>Debrief
            </Link>
            {data.cadence ? <PersonSnooze personId={id} snoozedUntil={snoozedUntil} /> : null}
            <Link
              href={`/send?person=${id}`}
              className="inline-flex items-center gap-1 rounded-full border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium hover:border-accent-300 hover:bg-accent-50 hover:text-accent-800 dark:border-neutral-700 dark:bg-neutral-900 dark:hover:border-accent-800 dark:hover:bg-accent-950/50 dark:hover:text-accent-200"
              title="Write a text to them and send it"
            >
              ✉ Send a text
            </Link>
          </div>
          {p.summary ? (
            <p className="mt-3 max-w-2xl text-[15px] leading-relaxed">{p.summary}</p>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Link href={`/network?focus=${id}`} className={quietButtonClass}>
            Network
          </Link>
          <Link href={`/people/${id}/edit`} className={quietButtonClass}>
            Edit
          </Link>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-6">
          {claude ? (
            <div id="catch-up" className="flex flex-wrap gap-2">
              <AskClaude reach={claude} prompt={promptText('catch_me_up', askAbout)}>
                Catch me up
              </AskClaude>
              <AskClaude reach={claude} prompt={promptText('draft_text', askAbout)}>
                Draft a text
              </AskClaude>
            </div>
          ) : null}

          <Section id="talk-next" title="Talk about next time">
            {data.talkingPoints.length > 0 ? (
              <ul className="mb-3 space-y-1">
                {data.talkingPoints.map((tp) => (
                  <li key={tp.id} className="flex items-start gap-2 text-sm">
                    <form action={completeTalkingPoint.bind(null, id, tp.id, true)}>
                      <button
                        aria-label="Mark as talked about"
                        title="Talked about it"
                        className="mt-0.5 h-4 w-4 rounded border border-neutral-400 hover:bg-emerald-100"
                      />
                    </form>
                    <span className="flex-1">{tp.body}</span>
                    <Remove action={removeTalkingPoint.bind(null, id, tp.id)} label="Remove" />
                  </li>
                ))}
              </ul>
            ) : null}
            <TalkingPointForm personId={id} />
            <div className="mt-3">
              <AskClaude
                reach={claude}
                prompt={promptText('talking_points', askAbout)}
                className={linkButtonClass}
              >
                Suggest from notes
              </AskClaude>
            </div>
          </Section>

          {loops.length > 0 ? (
            <Section title={`Open loops · ${loops.length}`}>
              <OpenLoops
                today={today}
                showPerson={false}
                loops={loops.map((l) => ({
                  id: l.id,
                  title: l.title,
                  quote: l.quote,
                  dueOn: l.dueOn,
                  remindOn: defaultLoopDay(l, today),
                  foundBy: l.foundBy,
                  sourceKind: l.sourceKind,
                  person: null,
                }))}
              />
            </Section>
          ) : null}

          <Section id="log-touch" title={`Log a touch with ${who}`}>
            <LogTouchForm
              personId={id}
              firstName={p.nickname || p.firstName}
              talkingPoints={data.talkingPoints.map((t) => ({ id: t.id, body: t.body }))}
            />
          </Section>

          {data.pinned.length > 0 ? (
            <Section title="Pinned">
              <div className="space-y-4">
                {data.pinned.map((n) => (
                  <NoteCard
                    key={n.id}
                    id={n.id}
                    body={n.body}
                    files={noteFiles.get(n.id)}
                    pinned
                    meta={<span>📌 {timeAgo(n.createdAt)}</span>}
                  >
                    <Markdown body={n.body} />
                  </NoteCard>
                ))}
              </div>
            </Section>
          ) : null}

          <Section title="Notes and timeline">
            <NoteForm personId={id} about={data.name} />
            <Timeline items={data.timeline} personId={id} files={noteFiles} />
          </Section>
        </div>

        <aside className="min-w-0 space-y-4">
          <TouchStats stats={stats} who={who} fit={fit} />
          <PersonEmail personId={id} who={who} />
          {photos ? <PhotosCard photos={photos} who={who} /> : null}

          <Section title="Contact">
            {data.contacts.length === 0 ? null : (
              <ul className="mb-2 space-y-1.5 text-sm">
                {data.contacts.map((c) => {
                  const href = contactHref(c.kind as ContactKind, c.value);
                  return (
                    <li key={c.id} className="flex items-center gap-2">
                      <span className="w-16 shrink-0 truncate text-xs text-neutral-500">
                        {c.label ?? c.kind}
                      </span>
                      {href ? (
                        <a
                          href={href}
                          className="min-w-0 flex-1 truncate hover:underline"
                          target={c.kind === 'url' || c.kind === 'social' ? '_blank' : undefined}
                          rel="noreferrer"
                        >
                          {c.kind === 'phone' ? formatPhone(c.value) : c.value}
                        </a>
                      ) : (
                        <span className="min-w-0 flex-1 truncate">{c.value}</span>
                      )}
                      <Remove action={removeContact.bind(null, id, c.id)} label="Remove" />
                    </li>
                  );
                })}
              </ul>
            )}
            {commsBase && commsContact ? (
              <p className="mb-2 text-sm">
                <a
                  href={`${commsBase}/people/${encodeURIComponent(commsContact)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:underline"
                >
                  Open in Comms ↗
                </a>
              </p>
            ) : null}
            <AddContact personId={id} />
          </Section>

          <Section
            id="details"
            title="Details"
            action={
              <Link href="/settings/fields" className="text-xs text-neutral-500 hover:underline">
                Manage fields
              </Link>
            }
          >
            <PersonFields personId={id} fields={fieldsForPerson(db(), id)} />
          </Section>

          <Section id="files" title="Files and photos">
            <FilesCard personId={id} files={files} />
          </Section>

          <Section title="Work">
            {data.jobs.length === 0 ? null : (
              <ul className="mb-2 space-y-2 text-sm">
                {data.jobs.map(({ position: pos, company }) => (
                  <li key={pos.id} className="flex items-start gap-2">
                    <div className={`min-w-0 flex-1 ${pos.endedOn ? 'text-neutral-500' : ''}`}>
                      <Link
                        href={`/companies/${company.id}`}
                        className="font-medium hover:underline"
                      >
                        {company.name}
                      </Link>
                      {pos.title ? <div>{pos.title}</div> : null}
                      {pos.startedOn || pos.endedOn ? (
                        <div className="text-xs text-neutral-500">
                          {formatPartialDate(pos.startedOn) ?? '?'} –{' '}
                          {formatPartialDate(pos.endedOn) ?? 'now'}
                        </div>
                      ) : null}
                    </div>
                    {!pos.endedOn ? (
                      <form action={endPosition.bind(null, id, pos.id, true)}>
                        <button
                          className="text-xs text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100"
                          title="They left"
                        >
                          Left
                        </button>
                      </form>
                    ) : null}
                    <Remove action={removePosition.bind(null, id, pos.id)} label="Remove" />
                  </li>
                ))}
              </ul>
            )}
            <AddPosition personId={id} companies={companyOptions()} />
          </Section>

          <Section title="Important dates">
            {data.dates.length === 0 ? null : (
              <ul className="mb-2 space-y-1.5 text-sm">
                {data.dates.map((d) => {
                  const turns = d.kind === 'birthday' ? ageOn(d.year, d.next.year) : null;
                  const years = d.kind === 'anniversary' ? ageOn(d.year, d.next.year) : null;
                  return (
                    <li key={d.id} className="flex items-start gap-2">
                      <div className="flex-1">
                        <div>
                          <span className="font-medium">
                            {d.kind === 'birthday'
                              ? 'Birthday'
                              : d.kind === 'anniversary'
                                ? 'Anniversary'
                                : d.label}
                          </span>{' '}
                          <span className="text-neutral-500">
                            {formatMonthDay(d.month, d.day, d.year)}
                          </span>
                        </div>
                        <div
                          className={`text-xs ${d.next.daysAway <= 14 ? 'text-amber-700 dark:text-amber-400' : 'text-neutral-500'}`}
                        >
                          {formatDaysAway(d.next.daysAway)}
                          {turns ? `, turns ${turns}` : ''}
                          {years ? `, ${years} years` : ''}
                          {d.remindDaysBefore === null ? ' · no reminder' : ''}
                        </div>
                      </div>
                      <Remove action={removeDate.bind(null, id, d.id)} label="Remove" />
                    </li>
                  );
                })}
              </ul>
            )}
            <AddDate personId={id} />
          </Section>

          <Section title="People in their life">
            {data.relationships.length === 0 &&
            !data.introducedBy &&
            data.introduced.length === 0 ? null : (
              <ul className="mb-2 space-y-1.5 text-sm">
                {data.relationships.map((r) => (
                  <li key={r.id} className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-xs text-neutral-500">
                      {r.label ?? RELATIONSHIP_LABELS[r.kind]}
                    </span>
                    <span className="flex-1">
                      {r.other.id ? (
                        <PersonLink id={r.other.id} name={r.other.name} />
                      ) : (
                        r.other.name
                      )}
                    </span>
                    <Remove action={removeRelationship.bind(null, id, r.id)} label="Remove" />
                  </li>
                ))}
                {data.introducedBy ? (
                  <li className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-xs text-neutral-500">Introduced you</span>
                    <PersonLink id={data.introducedBy.id} name={data.introducedBy.name} />
                  </li>
                ) : null}
                {data.introduced.length > 0 ? (
                  <li className="flex items-start gap-2">
                    <span className="w-20 shrink-0 text-xs text-neutral-500">
                      Introduced you to
                    </span>
                    <span className="flex-1">
                      {data.introduced.map((x, i) => (
                        <span key={x.id}>
                          {i > 0 ? ', ' : ''}
                          <PersonLink id={x.id} name={x.name} />
                        </span>
                      ))}
                    </span>
                  </li>
                ) : null}
              </ul>
            )}
            <AddRelationship personId={id} firstName={p.nickname || p.firstName} />
          </Section>

          <Section
            title="How you met"
            action={
              <Link
                href={`/people/${id}/edit`}
                className="text-xs text-neutral-500 hover:underline"
              >
                Edit
              </Link>
            }
          >
            {p.howWeMet || p.metOn || data.introducedBy ? (
              <div className="space-y-1 text-sm">
                {p.howWeMet ? <p>{p.howWeMet}</p> : null}
                <p className="text-xs text-neutral-500">
                  {[
                    p.metOn ? formatPartialDate(p.metOn) : null,
                    data.introducedBy ? `via ${data.introducedBy.name}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
            ) : (
              <Empty>Not written down yet.</Empty>
            )}
          </Section>

          <Section title="Reminders">
            {
              <ReminderList
                showPerson={false}
                reminders={data.reminders.map((r) => ({
                  id: r.id,
                  title: r.title,
                  dueOn: r.dueOn,
                  repeat: r.repeat,
                  person: { id, name: data.name },
                }))}
              />
            }
            <div className="mt-2">
              <AddReminderForm personId={id} collapsed />
            </div>
          </Section>
        </aside>
      </div>
    </div>
  );
}

function Timeline({
  items,
  personId,
  files,
}: {
  items: TimelineItem[];
  personId: string;
  files: Map<string, FileInfo[]>;
}) {
  if (items.length === 0) {
    return <p className="mt-6 text-sm text-neutral-500">Notes and touches will show up here.</p>;
  }
  return (
    <ol className="mt-6 space-y-5 border-l border-neutral-200 pl-4 dark:border-neutral-800">
      {items.map((item) =>
        item.type === 'note' ? (
          <li key={item.id} className="relative">
            <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-neutral-300 dark:bg-neutral-600" />
            <NoteCard
              id={item.id}
              body={item.body}
              files={files.get(item.id)}
              pinned={false}
              meta={
                <>
                  <span>Note</span>
                  {item.about ? (
                    <>
                      <span>on</span>
                      <Link
                        href={`/${item.about.kind === 'person' ? 'people' : 'companies'}/${item.about.id}`}
                        className="font-medium hover:underline"
                      >
                        {item.about.name}
                      </Link>
                    </>
                  ) : null}
                  <span>· {timeAgo(item.at)}</span>
                </>
              }
            >
              <Markdown body={item.body} />
            </NoteCard>
          </li>
        ) : (
          <li key={item.id} id={item.id} className="group relative scroll-mt-20">
            <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-emerald-500" />
            <div className="mb-1 flex items-center justify-between text-xs text-neutral-500">
              <span>
                <span className="font-medium text-neutral-700 dark:text-neutral-300">
                  {TOUCH_VERB[item.kind] ?? 'Touch'}
                </span>
                {item.with.length > 0 ? (
                  <>
                    {' with '}
                    {item.with.map((w, i) => (
                      <span key={w.id}>
                        {i > 0 ? ', ' : ''}
                        <Link href={`/people/${w.id}`} className="hover:underline">
                          {w.name}
                        </Link>
                      </span>
                    ))}
                  </>
                ) : null}{' '}
                · {formatDate(item.at)}
              </span>
              <UndoButton
                action={deleteTouch.bind(null, personId, item.id)}
                className="opacity-100 hover:text-red-600 focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              >
                Delete
              </UndoButton>
            </div>
            {item.body ? <Markdown body={item.body} /> : null}
          </li>
        ),
      )}
    </ol>
  );
}

/** A Date as `YYYY-MM-DD` in the server's time zone. */
function dayOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function safeLocalTime(timeZone: string): string | null {
  try {
    return formatTime(new Date(), timeZone);
  } catch {
    return null;
  }
}

const KIND_NOUN: Record<string, string> = {
  meet: 'in person',
  call: 'calls',
  text: 'texts',
  video: 'video calls',
  email: 'email',
  social: 'social',
  other: 'other',
};

const every = (days: number) => {
  const d = Math.max(1, Math.round(days));
  if (d < 14) return `${d} day${d === 1 ? '' : 's'}`;
  if (d < 60) return `${Math.round(d / 7)} weeks`;
  if (d < 700) return `${Math.round(d / 30)} months`;
  return `${Math.round(d / 365)} years`;
};

/** A year of touches at a glance, and how the usual gap compares to their cadence. */
function TouchStats({
  stats: s,
  who,
  fit,
}: {
  stats: PersonStats;
  who: string;
  fit: CadenceFitView | null;
}) {
  if (s.total === 0) return null;
  const gap = s.medianGap;
  const verdict =
    gap === null || !s.cadence
      ? null
      : gap <= s.cadence
        ? { text: 'within cadence', cls: 'text-emerald-700 dark:text-emerald-400' }
        : gap <= s.cadence * 1.5
          ? { text: 'a little over cadence', cls: 'text-amber-700 dark:text-amber-400' }
          : { text: 'well over cadence', cls: 'text-rose-700 dark:text-rose-400' };
  return (
    <Section title="Keeping in touch">
      <Sparkline weeks={s.weeks} label={`Touches with ${who} each week for the last year`} />
      <div className="mt-1 flex justify-between text-[11px] text-neutral-500">
        <span>a year ago</span>
        <span>this week</span>
      </div>
      <dl className="mt-3 space-y-1.5 text-sm">
        <div className="flex gap-2">
          <dt className="text-neutral-500">Touches</dt>
          <dd className="ml-auto text-right tabular-nums">
            {s.lastYear} past year · {s.total} in all
          </dd>
        </div>
        {gap !== null ? (
          <div className="flex gap-2">
            <dt className="text-neutral-500">Usual gap</dt>
            <dd className="ml-auto text-right">
              {every(gap)}
              {s.cadence ? (
                <span className="text-neutral-500"> vs every {every(s.cadence)}</span>
              ) : null}
              {verdict ? <div className={`text-xs ${verdict.cls}`}>{verdict.text}</div> : null}
            </dd>
          </div>
        ) : null}
        {s.avgGap !== null && gap !== null && Math.abs(s.avgGap - gap) >= 7 ? (
          <div className="flex gap-2">
            <dt className="text-neutral-500">Average gap</dt>
            <dd className="ml-auto text-right">{every(s.avgGap)}</dd>
          </div>
        ) : null}
        {s.onTime ? (
          <div className="flex gap-2">
            <dt className="text-neutral-500">On time</dt>
            <dd className="ml-auto text-right tabular-nums">
              {Math.round((s.onTime.onTime / s.onTime.total) * 100)}%{' '}
              <span className="text-neutral-500">
                ({s.onTime.onTime} of {s.onTime.total})
              </span>
            </dd>
          </div>
        ) : null}
        {s.firstAt ? (
          <div className="flex gap-2">
            <dt className="text-neutral-500">Since</dt>
            <dd className="ml-auto text-right">
              {dayText({ year: s.firstAt.getFullYear(), month: s.firstAt.getMonth() + 1 })}
              {s.topKind ? (
                <span className="text-neutral-500">
                  {' '}
                  · mostly {KIND_NOUN[s.topKind] ?? s.topKind}
                </span>
              ) : null}
            </dd>
          </div>
        ) : null}
      </dl>
      {fit ? <CadenceFitNudge fit={fit} firstName={who} /> : null}
    </Section>
  );
}

/** From Apple Photos (linked on Settings → Photos): how many photos, and the last one. */
function PhotosCard({ photos, who }: { photos: PersonPhotos; who: string }) {
  const day = (iso: string) => formatDate(iso);
  const last = photos.together?.last ?? photos.last;
  return (
    <Section
      title="Photos"
      action={
        <Link href="/settings/photos" className="text-neutral-500 hover:underline">
          Manage
        </Link>
      }
    >
      {photos.thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/photos/thumb?id=${encodeURIComponent(photos.thumb)}`}
          alt={photos.together ? `Your last photo with ${who}` : `The last photo of ${who}`}
          className="mb-3 aspect-[4/3] w-full rounded-lg object-cover"
          loading="lazy"
        />
      ) : null}
      <dl className="space-y-1 text-sm">
        {last ? (
          <div className="flex justify-between gap-2">
            <dt className="text-neutral-500">
              {photos.together ? 'Last photo together' : 'Last photo'}
            </dt>
            <dd title={day(last)}>{timeAgo(new Date(last))}</dd>
          </div>
        ) : null}
        {photos.together ? (
          <div className="flex justify-between gap-2">
            <dt className="text-neutral-500">Together</dt>
            <dd>
              {photos.together.photos} photo{photos.together.photos === 1 ? '' : 's'}
            </dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-2">
          <dt className="text-neutral-500">Of {who}</dt>
          <dd>
            {photos.photos} photo{photos.photos === 1 ? '' : 's'}
            {photos.first ? ` since ${new Date(photos.first).getFullYear()}` : ''}
          </dd>
        </div>
      </dl>
    </Section>
  );
}
