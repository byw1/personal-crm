/**
 * What Claude is told about a person: the record and the most recent notes
 * and touches, as plain text. Phone numbers, emails and addresses are left
 * out; Claude doesn't need them to write a brief or a text.
 */
import type { Database } from '@crm/db';
import { fullName } from '@crm/core/shared';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Readable mention tokens: `@[Ana Ruiz](per_1)` → `Ana Ruiz`. */
export function plainMentions(text: string): string {
  return text.replace(/@\[([^\]]*)\]\([^)]*\)/g, '$1');
}

function day(ms: number | Date): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function clip(text: string, max: number): string {
  const t = plainMentions(text).trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

export interface Dossier {
  name: string;
  firstName: string;
  text: string;
  /** Open talking points, so suggestions don't repeat them. */
  talkingPoints: string[];
  /** A phone number for an "Open in Messages" link (never sent to Claude). */
  phone: string | null;
}

type Row = Record<string, unknown>;

export function personDossier(
  db: Database,
  personId: string,
  opts: { maxItems?: number } = {},
): Dossier | null {
  const q = (sql: string, ...args: unknown[]) => db.$client.prepare(sql).all(...args) as Row[];
  const p = db.$client
    .prepare(
      `select p.*, c.name as circle_name, c.cadence_days as circle_cadence
         from people p left join circles c on c.id = p.circle_id
        where p.id = ? and p.deleted_at is null`,
    )
    .get(personId) as Row | undefined;
  if (!p) return null;

  const name = fullName({
    firstName: p.first_name as string,
    lastName: p.last_name as string | null,
    nickname: p.nickname as string | null,
  });
  const lines: string[] = [`Name: ${name}`];
  if (p.nickname) lines.push(`Goes by: ${p.nickname}`);
  if (p.summary) lines.push(`Summary: ${p.summary}`);
  const place = [p.city, p.region, p.country].filter(Boolean).join(', ');
  if (place) lines.push(`Lives in: ${place}`);
  if (p.circle_name) lines.push(`Circle: ${p.circle_name}`);
  if (p.how_we_met) lines.push(`How we met: ${p.how_we_met}`);
  if (p.met_on) lines.push(`Met: ${p.met_on}`);
  lines.push(
    p.last_touch_at
      ? `Last in touch: ${day(p.last_touch_at as number)}`
      : 'Last in touch: never logged',
  );

  const jobs = q(
    `select co.name as company, pos.title, pos.started_on, pos.ended_on
       from positions pos join companies co on co.id = pos.company_id
      where pos.person_id = ? order by pos.ended_on is not null, pos.started_on desc`,
    personId,
  );
  for (const j of jobs) {
    const role = [j.title, j.company].filter(Boolean).join(' at ');
    lines.push(`${j.ended_on ? 'Used to work' : 'Works'}: ${role}`);
  }

  const tags = q(
    `select t.name from person_tags pt join tags t on t.id = pt.tag_id where pt.person_id = ?`,
    personId,
  ).map((t) => t.name as string);
  if (tags.length) lines.push(`Tags: ${tags.join(', ')}`);

  for (const d of q(`select * from important_dates where person_id = ?`, personId)) {
    const label =
      d.kind === 'birthday' ? 'Birthday' : d.kind === 'anniversary' ? 'Anniversary' : d.label;
    lines.push(
      `${label}: ${MONTHS[(d.month as number) - 1]} ${d.day}${d.year ? `, ${d.year}` : ''}`,
    );
  }

  const rels = q(
    `select r.kind, r.label, r.related_name, o.first_name, o.last_name
       from relationships r left join people o on o.id = r.related_person_id
      where r.person_id = ?
     union all
     select r.kind, r.label, null, o.first_name, o.last_name
       from relationships r join people o on o.id = r.person_id
      where r.related_person_id = ?`,
    personId,
    personId,
  );
  for (const r of rels) {
    const other =
      (r.related_name as string) ?? [r.first_name, r.last_name].filter(Boolean).join(' ');
    lines.push(`Related: ${other} (${r.label ?? r.kind})`);
  }

  const talking = q(
    `select body from talking_points where person_id = ? and done_at is null order by created_at`,
    personId,
  ).map((t) => t.body as string);
  if (talking.length) lines.push(`Already planned to bring up: ${talking.join('; ')}`);

  const due = q(
    `select title, due_on from reminders
      where person_id = ? and done_at is null and deleted_at is null order by due_on`,
    personId,
  );
  for (const r of due) lines.push(`Reminder due ${r.due_on}: ${r.title}`);

  const max = opts.maxItems ?? 40;
  const items = q(
    `select * from (
       select 'note' as type, n.created_at as at, n.body as body, null as kind
         from notes n
        where n.deleted_at is null
          and (n.person_id = @id or exists (select 1 from note_mentions m
                                            where m.note_id = n.id and m.person_id = @id))
       union all
       select 'touch', t.occurred_at, t.body, t.kind
         from touches t join touch_people tp on tp.touch_id = t.id
        where tp.person_id = @id and t.deleted_at is null
     ) order by at desc limit @max`,
    { id: personId, max },
  );
  if (items.length) {
    lines.push('', 'Recent notes and touches, newest first:');
    for (const it of items) {
      const when = day(it.at as number);
      const body = it.body ? clip(it.body as string, 1500) : '';
      lines.push(
        it.type === 'note'
          ? `- ${when} note: ${body}`
          : `- ${when} ${it.kind}${body ? `: ${body}` : ''}`,
      );
    }
  } else {
    lines.push('', 'No notes or touches logged yet.');
  }

  const phone = db.$client
    .prepare(
      `select value from contact_methods where person_id = ? and kind = 'phone'
        order by is_primary desc, sort limit 1`,
    )
    .get(personId) as { value: string } | undefined;

  return {
    name,
    firstName: ((p.nickname as string) || (p.first_name as string)) ?? name,
    text: lines.join('\n'),
    talkingPoints: talking,
    phone: phone?.value ?? null,
  };
}
