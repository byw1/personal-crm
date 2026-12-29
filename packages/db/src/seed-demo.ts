/**
 * Fill a database with made-up people for performance work:
 *
 *   pnpm --filter @crm/db build
 *   CRM_DATA_DIR=/tmp/crm-perf node packages/db/dist/migrate.js
 *   CRM_DATA_DIR=/tmp/crm-perf node packages/db/dist/seed-demo.js 5000
 *
 * Deterministic (same count, same data), and refuses to touch a database
 * that already has people in it, so it can't mix fake people into real ones.
 */
import { databasePath } from './paths.js';
import { openSqlite } from './client.js';
import { genId } from './schema/_helpers.js';

const FIRST =
  'Ada Ben Cara Dev Eli Fay Gus Hana Ivan Jo Kai Lena Milo Nora Omar Pia Quinn Rosa Sam Tess Uma Vik Wren Xia Yuri Zoe Amir Bea Cole Dina Ezra Flo Gwen Hugo Iris Jade Kofi Lior Maya Nils'.split(
    ' ',
  );
const LAST =
  'Abbott Baker Chen Diaz Evans Fischer Garcia Hughes Ito Jensen Kim Lopez Moreau Nguyen Okafor Patel Quist Rossi Silva Tanaka Usman Varga Weber Xu Young Zimmer Adler Brooks Costa Dubois'.split(
    ' ',
  );
const CITY =
  'Austin Berlin Chicago Denver Lisbon London Madrid Nairobi Oslo Paris Seoul Sydney Tokyo Toronto'.split(
    ' ',
  );
const TAGS = 'founder investor climbing book-club family school work neighbour mentor design'.split(
  ' ',
);
const KINDS = ['call', 'text', 'meet', 'video', 'email', 'social', 'other'] as const;
const WORDS =
  'coffee launch trip kids hiking project move intro dinner wedding conference podcast startup garden marathon recipe'.split(
    ' ',
  );

/** Small seeded PRNG so runs are repeatable. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedDemo(path: string, count: number): void {
  const db = openSqlite(path);
  const existing = (db.prepare('select count(*) as n from people').get() as { n: number }).n;
  if (existing > 0) throw new Error(`Refusing to seed: ${existing} people already in ${path}.`);

  const r = rng(42);
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const now = Date.now();
  const DAY = 86_400_000;
  const circles = (db.prepare('select id from circles').all() as { id: string }[]).map((c) => c.id);

  const ins = {
    company: db.prepare('insert into companies (id, name, domain, city) values (?, ?, ?, ?)'),
    person: db.prepare(
      `insert into people (id, first_name, last_name, city, circle_id, starred, last_touch_at, summary, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    method: db.prepare(
      'insert into contact_methods (id, person_id, kind, value, normalized, is_primary) values (?, ?, ?, ?, ?, 1)',
    ),
    position: db.prepare(
      'insert into positions (id, person_id, company_id, title) values (?, ?, ?, ?)',
    ),
    tag: db.prepare('insert into tags (id, name) values (?, ?)'),
    personTag: db.prepare('insert or ignore into person_tags (person_id, tag_id) values (?, ?)'),
    touch: db.prepare('insert into touches (id, kind, occurred_at, body) values (?, ?, ?, ?)'),
    touchPerson: db.prepare('insert into touch_people (touch_id, person_id) values (?, ?)'),
    note: db.prepare(
      'insert into notes (id, body, person_id, created_at, updated_at) values (?, ?, ?, ?, ?)',
    ),
    date: db.prepare(
      "insert into important_dates (id, person_id, kind, month, day, year) values (?, ?, 'birthday', ?, ?, ?)",
    ),
    reminder: db.prepare(
      'insert into reminders (id, person_id, title, due_on) values (?, ?, ?, ?)',
    ),
    email: db.prepare(
      `insert into email_messages (id, message_id, thread_key, direction, from_email, subject, snippet, sent_at, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    emailPerson: db.prepare(
      'insert into email_people (email_id, person_id, role) values (?, ?, ?)',
    ),
  };

  db.transaction(() => {
    const companyIds: string[] = [];
    for (let i = 0; i < Math.max(20, Math.round(count / 12)); i++) {
      const id = genId('co')();
      const name = `${pick(LAST)} ${pick(['Labs', 'Studio', 'Partners', 'Foods', 'Health', 'Capital'])} ${i}`;
      ins.company.run(id, name, `${name.toLowerCase().replace(/\W+/g, '')}.example`, pick(CITY));
      companyIds.push(id);
    }
    const tagIds = TAGS.map((t) => {
      const id = genId('tag')();
      ins.tag.run(id, t);
      return id;
    });

    const withEmail: { id: string; email: string }[] = [];
    for (let i = 0; i < count; i++) {
      const id = genId('per')();
      const first = pick(FIRST);
      const last = `${pick(LAST)}${i % 7 === 0 ? '' : ` ${i}`}`.trim();
      const created = now - Math.floor(r() * 1500) * DAY;
      const touches = Math.floor(r() * 8);
      let lastTouch: number | null = null;
      const touchTimes: number[] = [];
      for (let t = 0; t < touches; t++) touchTimes.push(now - Math.floor(r() * 700 * DAY));
      if (touchTimes.length) lastTouch = Math.max(...touchTimes);
      ins.person.run(
        id,
        first,
        last,
        pick(CITY),
        r() < 0.7 && circles.length ? pick(circles) : null,
        r() < 0.05 ? 1 : 0,
        lastTouch,
        r() < 0.5 ? `Met through ${pick(WORDS)}; into ${pick(WORDS)}.` : null,
        created,
        created,
      );
      const email = `${first}.${i}@example.test`.toLowerCase();
      ins.method.run(genId('cm')(), id, 'email', email, email);
      if (r() < 0.8)
        ins.position.run(
          genId('pos')(),
          id,
          pick(companyIds),
          pick(['CEO', 'Engineer', 'Designer', 'PM', 'Partner']),
        );
      for (let t = 0; t < Math.floor(r() * 3); t++) ins.personTag.run(id, pick(tagIds));
      for (const at of touchTimes) {
        const tid = genId('tch')();
        ins.touch.run(tid, pick(KINDS), at, r() < 0.5 ? `Talked about ${pick(WORDS)}` : null);
        ins.touchPerson.run(tid, id);
      }
      for (let n = 0; n < Math.floor(r() * 4); n++) {
        const at = now - Math.floor(r() * 900 * DAY);
        ins.note.run(
          genId('note')(),
          `${pick(WORDS)} ${pick(WORDS)}: ${Array.from({ length: 20 }, () => pick(WORDS)).join(' ')}`,
          id,
          at,
          at,
        );
      }
      if (r() < 0.4)
        ins.date.run(
          genId('dat')(),
          id,
          1 + Math.floor(r() * 12),
          1 + Math.floor(r() * 28),
          1960 + Math.floor(r() * 40),
        );
      if (r() < 0.1) {
        const due = new Date(now + Math.floor((r() - 0.3) * 60) * DAY).toISOString().slice(0, 10);
        ins.reminder.run(genId('rem')(), id, `Follow up about ${pick(WORDS)}`, due);
      }
      withEmail.push({ id, email });
    }

    // Two years of email with a third of them. Its own random numbers, so the
    // people above stay the same as before email was added.
    const e = rng(7);
    for (const p of withEmail) {
      if (e() > 0.33) continue;
      const messages = 1 + Math.floor(e() * 12);
      for (let m = 0; m < messages; m++) {
        const id = genId('em')();
        const incoming = e() < 0.5;
        const at = now - Math.floor(e() * 730 * DAY);
        ins.email.run(
          id,
          `${id}@example.test`,
          `${p.id}-${Math.floor(m / 3)}`,
          incoming ? 'in' : 'out',
          incoming ? p.email : 'you@example.test',
          `About the ${WORDS[Math.floor(e() * WORDS.length)]}`,
          'Are you free to talk about this next week?',
          at,
          at,
          at,
        );
        ins.emailPerson.run(id, p.id, incoming ? 'from' : 'to');
      }
    }

    // Custom fields, most of them filled in. Their own random numbers again.
    const f = rng(11);
    const field = db.prepare(
      `insert into custom_fields (id, name, kind, options, sort) values (?, ?, ?, ?, ?)`,
    );
    const value = db.prepare(
      `insert into custom_values (id, field_id, person_id, value) values (?, ?, ?, ?)`,
    );
    const DEMO_FIELDS: [string, string, string[]][] = [
      ['Diet', 'choice', ['Vegan', 'Vegetarian', 'Everything']],
      ['Shirt size', 'choice', ['S', 'M', 'L', 'XL']],
      ['Kids’ school', 'text', ['Oakwood', 'St Mary’s', 'Riverside']],
      ['Coffee order', 'text', ['Flat white', 'Black', 'Oat latte']],
      ['Likes hiking', 'yesno', ['yes', 'no']],
    ];
    DEMO_FIELDS.forEach(([name, kind, values], sort) => {
      const id = genId('fld')();
      field.run(id, name, kind, JSON.stringify(kind === 'choice' ? values : []), sort);
      for (const p of withEmail) {
        if (f() < 0.7) value.run(genId('cv')(), id, p.id, values[Math.floor(f() * values.length)]!);
      }
    });

    // A few files on some people. Tiny, but listed like real ones.
    const g = rng(13);
    const file = db.prepare(
      `insert into files (id, person_id, name, mime, size, has_thumb) values (?, ?, ?, ?, ?, ?)`,
    );
    const data = db.prepare(`insert into file_data (file_id, thumb, data) values (?, ?, ?)`);
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    for (const p of withEmail) {
      if (g() > 0.4) continue;
      const count = 1 + Math.floor(g() * 6);
      for (let n = 1; n <= count; n++) {
        const id = genId('file')();
        const photo = g() < 0.6;
        const name = photo ? `Photo ${n}.jpg` : `Notes from lunch ${n}.pdf`;
        const mime = photo ? 'image/jpeg' : 'application/pdf';
        file.run(id, p.id, name, mime, bytes.length, photo ? 1 : 0);
        data.run(id, photo ? bytes : null, bytes);
      }
    }
  })();
  db.exec('analyze');
  db.close();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const count = Number(process.argv[2] ?? 5000);
  const path = databasePath();
  const t = performance.now();
  seedDemo(path, count);
  console.log(`Seeded ${count} people into ${path} in ${Math.round(performance.now() - t)} ms.`);
}
