import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatPartialDate, timeAgo } from '@crm/core';
import { getCompany } from '@/server/companies';
import { trashCompany } from '@/server/actions';
import { PageCommands } from '@/components/commands/page-commands';
import { NoteForm } from '@/components/note-form';
import { Markdown } from '@/components/markdown';
import { db } from '@/server/db';
import { filesForNotes } from '@/server/model/files';
import { NoteCard } from '@/components/note-card';
import { Empty, PersonLink, Section, Tag, quietButtonClass } from '@/components/ui';
import { requireUser } from '@/server/session';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  return { title: getCompany((await params).id)?.company.name ?? 'Not found' };
}

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const data = getCompany(id);
  if (!data) notFound();
  const c = data.company;
  const noteFiles = filesForNotes(db(), [
    ...data.pinned.map((n) => n.id),
    ...data.timeline.filter((i) => i.type === 'note').map((i) => i.id),
  ]);
  const place = [c.city, c.region, c.country].filter(Boolean).join(', ');
  return (
    <div className="space-y-6">
      <PageCommands
        id="company"
        recent={{ href: `/companies/${id}`, title: c.name, subtitle: place || c.domain }}
        commands={[
          { id: 'edit', title: `Edit ${c.name}`, shortcut: 'e', href: `/companies/${id}/edit` },
          { id: 'note', title: 'Add a note', shortcut: 'n', focus: '#note-form textarea' },
          {
            id: 'trash',
            title: `Move ${c.name} to the trash`,
            keywords: ['delete', 'remove'],
            action: trashCompany.bind(null, id),
            then: '/companies',
          },
        ]}
      />
      <header className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">{c.name}</h1>
          <p className="mt-0.5 text-neutral-600 dark:text-neutral-400">
            {[
              c.website ? (
                <a
                  key="w"
                  href={/^https?:/.test(c.website) ? c.website : `https://${c.website}`}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:underline"
                >
                  {c.domain ?? c.website}
                </a>
              ) : null,
              place || null,
            ]
              .filter(Boolean)
              .flatMap((x, i) => (i ? [' · ', x] : [x]))}
          </p>
          {data.tags.length ? (
            <div className="mt-2 flex gap-1.5">
              {data.tags.map((t) => (
                <Tag key={t.id} name={t.name} />
              ))}
            </div>
          ) : null}
          {c.summary ? <p className="mt-3 max-w-2xl">{c.summary}</p> : null}
        </div>
        <Link href={`/companies/${id}/edit`} className={quietButtonClass}>
          Edit
        </Link>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-6">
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
          <Section title="Notes">
            <NoteForm companyId={id} about={c.name} />
            {data.timeline.length === 0 ? null : (
              <ol className="mt-6 space-y-5">
                {data.timeline.map((item) =>
                  item.type === 'note' ? (
                    <li key={item.id}>
                      <NoteCard
                        id={item.id}
                        body={item.body}
                        files={noteFiles.get(item.id)}
                        pinned={false}
                        meta={
                          <>
                            {item.about ? (
                              <>
                                <span>On</span>
                                <Link
                                  href={`/people/${item.about.id}`}
                                  className="font-medium hover:underline"
                                >
                                  {item.about.name}
                                </Link>
                                <span>·</span>
                              </>
                            ) : null}
                            <span>{timeAgo(item.at)}</span>
                          </>
                        }
                      >
                        <Markdown body={item.body} />
                      </NoteCard>
                    </li>
                  ) : null,
                )}
              </ol>
            )}
          </Section>
        </div>
        <aside className="min-w-0 space-y-4">
          <Section title="People there">
            {data.current.length === 0 ? (
              <Empty>Nobody yet. Add a job on someone’s page.</Empty>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {data.current.map((s) => (
                  <li key={s.id}>
                    <PersonLink id={s.id} name={s.name} />
                    {s.title ? <span className="text-neutral-500"> · {s.title}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>
          {data.past.length > 0 ? (
            <Section title="Used to work there">
              <ul className="space-y-1.5 text-sm">
                {data.past.map((s) => (
                  <li key={s.id + (s.endedOn ?? '')}>
                    <PersonLink id={s.id} name={s.name} />
                    <span className="text-neutral-500">
                      {s.title ? ` · ${s.title}` : ''} · until {formatPartialDate(s.endedOn)}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
