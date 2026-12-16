/**
 * Search by meaning, the offline half: turn a question like "who was
 * thinking about leaving their job?" into a wide set of search terms (word
 * stems plus related words), so notes that say "might quit Stripe" or "got
 * laid off" still turn up. With AI on, Claude widens the terms further and
 * rereads the matches (see the web app's server/ai/meaning.ts).
 */

const STOP = new Set(
  (
    'a an the and or but of to in on at for with about from by as is are was were be been being ' +
    'who whom whose what which when where why how that this these those it its they them their ' +
    'he him his she her hers we us our you your i me my mine do does did doing have has had ' +
    'having can could would should will shall may might must any anyone someone somebody people ' +
    'person everyone friends friend contacts know knew think thinking thought mentioned mention ' +
    'said say says talk talked talking told tell recently lately ever just really very more most ' +
    'some all no not one ones there here than then so if into over under up down out off again ' +
    'find show list give me get got going want wanted wants like'
  ).split(/\s+/),
);

/** Families of words that mean nearly the same thing in notes about people. */
const TOPICS: string[][] = [
  [
    'job',
    'jobs',
    'work',
    'career',
    'quit',
    'quitting',
    'resign',
    'leave',
    'leaving',
    'laid off',
    'layoff',
    'fired',
    'new role',
    'interview',
    'offer',
    'promotion',
    'promoted',
    'hired',
    'hiring',
    'boss',
    'manager',
    'startup',
    'sabbatical',
    'burnout',
    'burned out',
  ],
  ['move', 'moving', 'moved', 'relocat', 'new city', 'apartment', 'house', 'lease', 'mortgage'],
  [
    'baby',
    'pregnant',
    'pregnancy',
    'expecting',
    'newborn',
    'born',
    'kid',
    'kids',
    'son',
    'daughter',
    'parental leave',
    'maternity',
    'paternity',
    'adopt',
  ],
  [
    'wedding',
    'engaged',
    'engagement',
    'married',
    'marry',
    'fiance',
    'fiancé',
    'proposal',
    'proposed',
  ],
  [
    'sick',
    'illness',
    'surgery',
    'hospital',
    'health',
    'injur',
    'diagnos',
    'cancer',
    'therapy',
    'recover',
    'doctor',
    'treatment',
  ],
  [
    'grief',
    'passed away',
    'died',
    'death',
    'funeral',
    'loss',
    'lost',
    'divorce',
    'breakup',
    'broke up',
    'split',
  ],
  ['raise', 'raising', 'fundrais', 'invest', 'investor', 'funding', 'round', 'angel', 'seed', 'vc'],
  [
    'trip',
    'travel',
    'traveling',
    'vacation',
    'holiday',
    'flight',
    'visiting',
    'abroad',
    'sabbatical',
  ],
  [
    'school',
    'college',
    'university',
    'grad school',
    'mba',
    'degree',
    'phd',
    'study',
    'studying',
    'course',
  ],
  [
    'found',
    'founder',
    'founding',
    'start a company',
    'starting a company',
    'side project',
    'own company',
    'cofounder',
  ],
  [
    'stress',
    'stressed',
    'anxious',
    'anxiety',
    'struggl',
    'tough time',
    'hard time',
    'overwhelm',
    'lonely',
  ],
  [
    'hobby',
    'climb',
    'run',
    'running',
    'marathon',
    'cycling',
    'surf',
    'ski',
    'hike',
    'yoga',
    'golf',
    'tennis',
  ],
  ['house', 'home', 'buy', 'bought', 'renovat', 'remodel'],
  ['dog', 'cat', 'puppy', 'kitten', 'pet'],
  ['book', 'writing', 'novel', 'podcast', 'newsletter', 'blog'],
];

/** A crude stem good enough for prefix search: leaving → leav, studies → stud. */
export function stem(word: string): string {
  const w = word.toLowerCase();
  if (w.length <= 4) return w;
  for (const suf of ['ations', 'ation', 'ings', 'ing', 'ies', 'ied', 'ed', 'es', 'ly', 's']) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) return w.slice(0, -suf.length);
  }
  return w;
}

/**
 * Search terms for a question, widest first-class terms first: the
 * question's own word stems, then words from any topic they touch. Each
 * term is matched as a prefix.
 */
export function meaningTerms(question: string, max = 24): string[] {
  const words = question
    .toLowerCase()
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}'-]+/u)
    .map((w) => w.replace(/^'+|'+$/g, '').replace(/'s$/, ''))
    .filter((w) => w.length >= 2 && !STOP.has(w));
  const out: string[] = [];
  const add = (t: string) => {
    const v = t.trim().toLowerCase();
    if (v && !out.includes(v)) out.push(v);
  };
  for (const w of words) add(stem(w));
  const q = ` ${question.toLowerCase()} `;
  for (const topic of TOPICS) {
    const hit = topic.some(
      (t) =>
        q.includes(` ${t}`) ||
        words.some((w) => stem(w) === stem(t) || (t.length >= 4 && w.startsWith(t))),
    );
    if (hit) for (const t of topic) add(t.includes(' ') ? t : stem(t));
  }
  return out.slice(0, max);
}

/** An FTS5 query matching any of the terms (each as a prefix). Null if none. */
export function termsToFts(terms: string[]): string | null {
  const safe = terms
    .map((t) =>
      t
        .replace(/["*^:()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((t) => t.length >= 2);
  if (!safe.length) return null;
  return safe.map((t) => `"${t}"*`).join(' OR ');
}
