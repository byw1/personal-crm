/**
 * Matching names the way people remember them: "Bob" is Robert, "Jon" may be
 * John, and "Micheal" is a slip for Michael. Pure and free of imports, so the
 * browser (⌘K) and the server (`searchIndex`) match by the same rules. The
 * browser imports it as `@crm/db/names`.
 */

/** Lowercase, without accents, like the full-text index stores words. */
export function foldWord(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

/** "Mary-Ann O’Neil" → ["mary", "ann", "o", "neil"], folded. */
export function nameWords(text: string): string[] {
  return foldWord(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

// ─── Nicknames ────────────────────────────────────────────────────────────────

/**
 * One line per name: its spellings, then what people with it get called.
 * A short name can be on several lines (Alex, Sam, Chris).
 */
const NAMES = `
abigail: abby abbie gail
abraham: abe bram
adelaide adelheid: addie heidi
adrian adrien
agnes: aggie
aidan aiden ayden
aileen eileen
alan allan allen: al
albert: al bert bertie
alejandro: alex ale jandro
aleksandr aleksander: sasha alex sanya
alexander: alex al sandy xander lex sasha
alexandra aleksandra: alex sandra sandy lexi sasha
alexis: alex lexi
alfred alfredo: alf alfie fred freddie
alice alicia: ali
alison allison: ali allie
alistair alastair alasdair: ali al
amanda: mandy
amelia: amy millie
anastasia: ana stacy nastya
andrea: andy drea
andreas andres: andy
andrew: andy drew
angela angelina: angie
ann anne anna ana: annie nan
anthony antony antonio anton: tony ant toni
antoinette antonia: toni
arthur arturo: art artie
augustus augustine: gus augie
barbara: barb babs barbie
bartholomew: bart
beatrice beatriz beatrix: bea bee trixie
benedict: ben
benjamin: ben benny benji
bernard: bernie
bernadette: bernie
bradley bradford: brad
brandon branden
brian bryan bryon
bridget brigitte: biddy bridie
caitlin kaitlyn katelyn: cait kait kate
cameron: cam
caroline carolyn carolina: carol carrie caro
cassandra: cass cassie sandra
catherine katherine kathryn catharine katharine catarina katarina ekaterina: kate katie kathy cathy kat cat kit kitty kay katya
cecilia: cece celia cissy
charles carlos: charlie chuck chas chaz
charlotte: charlie lottie char
chloe khloe
christina kristina cristina: tina chris christy kris
christine kristine: chris chrissy christy kris tina
christopher kristopher: chris topher kit kris
clifford: cliff
constance: connie
cornelius: neil corny con
curtis: curt
cynthia: cindy
daniel: dan danny
danielle daniela daniella: dani ella
david: dave davey davy
deborah debra: deb debbie
dennis denis: denny
desmond: des
diana diane dianne: di
dmitri dmitry dimitri: dima
dominic dominick dominique: dom nick
donald: don donnie
donovan: don
dorothy dorothea: dot dottie dolly thea
douglas: doug
dylan dillon
edgar: ed eddie
edmund: ed eddie ned
eduardo: ed eddie edu lalo
edward: ed eddie ted teddy ned
edwin: ed eddie win
eleanor elena eleanora: ellie nell nora lena
elijah elias eli
elizabeth elisabeth: liz lizzie beth betty betsy eliza lisa libby bess liza elsie lilibet
emily emilia: em emmy millie
emmanuel emanuel manuel: manny manu manolo
enrique: kike quique
eric erik erick: rick
erin eryn
ernest ernesto: ernie
eugene: gene
eugenia: genie
evangeline: eva evie
evelyn: eve evie
ezekiel: zeke
fernando: nando fer
florence: flo florrie
frances francesca francisca: fran frankie franny chesca
francis francisco: frank fran frankie paco pancho cisco
franklin: frank
frederick frederic friedrich federico: fred freddie fritz rick
gabriel: gabe gabi
gabriella gabriela gabrielle: gabby gabi ella bri
geoffrey jeffrey jeffery: geoff jeff
george jorge: georgie
georgina georgia: georgie gina
gerald gerard gerardo: gerry jerry
gilbert: gil bert
giovanni: gio gianni vanni
giuseppe: beppe peppe joe
grace gracie
graham graeme
gregory: greg gregg
gretchen greta margarete: gretel
guadalupe: lupe lupita
guillermo: memo guille
gwendolyn: gwen wendy
hannah hanna
harold: harry hal
harriet: hattie harry
henry henrik enrico: harry hank hal
herbert: herb bert
hubert: bert hugh
hugh hugo: hughie
ian iain
ignacio: nacho iggy
irene: rene
isaac izaak: ike zac
isabella isabel isabelle isobel: bella izzy belle bel ella
ivan: vanya
jacob jakob: jake jay
jacqueline jaclyn: jackie jacqui
james: jim jimmy jamie jem
jane jayne: janie
janet janice: jan
jason jayson: jay
javier xavier: javi
jean jeanne jeanette: jeannie
jennifer: jen jenny jenn
jeremiah jeremy: jerry jem
jerome: jerry
jesus: chuy
jessica: jess jessie
joan joanne joanna johanna: jo joanie
john jon jonathan johnathan jonathon: johnny jonny jack
johannes: hans jo
jordan jordyn: jordy
jose: pepe
joseph josef: joe joey
josephine: jo josie
joshua: josh
juan: juanito
judith: judy jude
julia julie juliana juliet: jules
julian julius: jules
justin: jus
karen karin caryn
karl carl
kelly kelley
kenneth: ken kenny
kevin kevan: kev
kimberly kimberley: kim kimmy
kristen kristin kirsten: kris kirsty
laura lauren lorraine laurel: laurie lori
lawrence laurence lorenzo: larry laurie enzo
leah lea
leonard leonardo: leo len lenny
leon: leo
leslie lesley: les
lewis louis luis: lou lew louie
lillian lilian liliana: lily lil
lincoln: linc
louise luisa louisa: lou lulu
lucas lukas luke
lucy lucia lucille: lu luce
luigi: gigi gino
lydia: lyds
madeline madeleine madelyn: maddie mads
marcus marc mark markus marco
margaret margarita marguerite: maggie meg peggy marge margie greta daisy rita megan
maria marie mary: mia mimi molly polly
marianne maryanne
martin martyn: marty
martha marta: marty
marvin: marv
matilda mathilda: tilly mattie
matthew mathew matteo: matt matty
maurice: mo
maximilian maxwell maximiliano: max
maxine: max
megan meghan meagan: meg
melanie: mel
melissa: mel missy lissa
melvin: mel
mercedes: mercy
michael micheal mikael miguel mikhail: mike mikey mick micky mickey misha
michelle michele: shelly chelle mish
mitchell: mitch
mohammed muhammad mohamed mohammad muhammed mohamad: mo moe
montgomery: monty
moses: moe
nancy: nan
natalie natalia nathalie: nat nattie tasha
natasha: tasha nat
nathan nathaniel nathanial: nate nat
nicholas nicolas nikolas nikolai: nick nicky nico niko cole klaus kolya
nicole nichole nicola: nicky nikki nic
noah noa
oliver olivier: ollie
olivia: liv livvy ollie
oscar oskar: ozzie
oswald: oz ozzie
pamela: pam
patricia: pat patty tricia trish patsy
patrick padraig: pat paddy rick
paul pablo paolo
penelope: penny nell
percival: percy
peter pedro piotr pietro: pete
philip phillip: phil pip
philippa: pippa pip
phoebe phebe
priscilla: cilla
prudence: prue
rachel rachael rachelle: rach
randall randolph: randy
raphael rafael: rafa rafi
raymond: ray
rebecca rebekah: becky becca bex reba
reginald: reg reggie
renee rene
richard ricardo: rick ricky rich richie dick
robert roberto: bob bobby rob robbie bert beto
roberta: bobbie robbie
robin robyn
roderick rodrigo: rod roddy rick
rodney: rod
roger rodger
ronald: ron ronnie
rosemary: rose rosie romy
rosa rose rosalind: rosie roz
roxanne roxana: roxy
russell: russ rusty
ryan rian
salvador salvatore: sal
samantha: sam sammy
samuel: sam sammy
sandra: sandy
santiago: santi
sarah sara: sally sadie
savannah savanna
sean shawn shaun shane
sebastian: seb bas bash
sergei sergey sergio: serge
shannon: shan
sharon: shaz
sheila: shell
shirley: shirl
sidney sydney: sid syd
simon: si
simone: sim
solomon: sol
sophia sofia sophie: soph
stanley: stan
stephanie stefanie: steph stevie
stephen steven stefan esteban: steve stevie
stewart stuart: stu stew
susan suzanne susanna susannah: sue susie suzy
sylvester: sly
sylvia silvia: syl
tabitha: tabby
tamara: tammy tam
terence terrence terrance: terry
teresa theresa therese: terry tess tessa tracy resa
thaddeus: tad thad ted
theodore: ted teddy theo
theodora: thea dora teddy
thomas tomas tommaso: tom tommy
tiffany: tiff
timothy: tim timmy
tobias: toby
tracy tracey
tristan tristram: tris
ursula: ursa
valentina valentine: val tina
valerie: val
vanessa: nessa
veronica: ronnie roni vera
victor viktor: vic
victoria: vicky vicki tori vic
vincent vicente vincenzo: vince vinnie vin enzo
violet viola: vi
virginia: ginny ginger
vivian vivienne: viv
vladimir: vova vlad
walter: walt wally
wendy wendi
wilfred: wilf fred
wilhelmina: mina willa billie
william wilhelm: bill billy will willy liam wills
winifred: winnie freddie
winston: win winnie
yekaterina: katya
yevgeny evgeny: zhenya
youssef yusuf yousef yousuf
yvonne evonne: eve
zachary zachariah zackary: zach zack zak
zoe zoey
`;

/** word → every other word that can mean the same name. */
let nicknames: Map<string, Set<string>> | null = null;

function buildNicknames(): Map<string, Set<string>> {
  const rows = NAMES.trim()
    .split('\n')
    .map((line) => {
      const [formal = '', short = ''] = line.split(':');
      const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
      return { formal: words(formal), short: words(short) };
    });
  const lines = new Map<string, number>();
  for (const r of rows) for (const s of r.short) lines.set(s, (lines.get(s) ?? 0) + 1);
  const out = new Map<string, Set<string>>();
  const add = (word: string, others: string[]) => {
    const set = out.get(word) ?? new Set<string>();
    for (const o of others) if (o !== word) set.add(o);
    out.set(word, set);
  };
  for (const { formal, short } of rows) {
    for (const f of formal) add(f, [...formal, ...short]);
    // "Bob" is only ever a Robert, so Rob counts too. "Alex" could be several
    // names, so it finds Alexander and Alexandra but not every Sandy.
    for (const s of short) add(s, lines.get(s) === 1 ? [...formal, ...short] : formal);
  }
  return out;
}

/** Other forms of a name: "bob" → robert, rob, bobby… Empty for other words. */
export function nameVariants(word: string): string[] {
  nicknames ??= buildNicknames();
  return [...(nicknames.get(foldWord(word)) ?? [])];
}

// ─── Typos ────────────────────────────────────────────────────────────────────

/** How many slips a word may have. Short words and numbers must be right. */
export function typoBudget(word: string): number {
  if (/\p{N}/u.test(word)) return 0;
  const n = word.length;
  return n < 4 ? 0 : n < 8 ? 1 : 2;
}

/**
 * How many slips `typed` is from `word`, or from the start of it when someone
 * is still typing ("michea" for Michael). A slip is a letter missing, extra or
 * wrong, or two swapped. Null when it's more than the word allows, or when it
 * starts with another letter: people rarely get the first one wrong, and
 * allowing it makes Karen match Darren.
 */
export function typoDistance(typed: string, word: string): number | null {
  const max = typoBudget(typed);
  if (max === 0 || word.length < typed.length - max) return null;
  const swapped = typed[0] === word[1] && typed[1] === word[0];
  if (typed[0] !== word[0] && !swapped) return null;

  const n = typed.length;
  // Letters past this can't matter: they'd only be the untyped rest.
  const m = Math.min(word.length, n + max);
  const partial = n >= 5;
  let before: number[] = [];
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= m; j++) {
      const same = typed[i - 1] === word[j - 1];
      let d = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1]) {
        d = Math.min(d, before[j - 2]! + 1);
      }
      row.push(d);
      if (d < least) least = d;
    }
    if (least > max) return null;
    before = prev;
    prev = row;
  }
  let best = m === word.length ? prev[m]! : Infinity;
  if (partial) for (const d of prev) best = Math.min(best, d);
  return best <= max ? best : null;
}

// ─── Finding names in a list ──────────────────────────────────────────────────

/** How a result matched: as typed, by another form of the name, or despite a typo. */
export type NameMatch = 'exact' | 'nickname' | 'typo';

export interface NameEntry {
  id: string;
  /** Folded words of the name and nickname. */
  words: string[];
  /** Lower comes first when two match equally well. */
  rank: number;
}

export interface NameHit<T extends NameEntry> {
  entry: T;
  match: NameMatch;
}

const wordScore = (typed: string, variants: Set<string>, words: string[], typos: boolean) => {
  let best = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    let s = 0;
    if (w === typed) s = 100;
    else if (w.startsWith(typed)) s = 80;
    else if (variants.has(w)) s = 40;
    else if (typos) {
      const d = typoDistance(typed, w);
      if (d !== null) s = 20 - d * 5;
    }
    // A first name beats a last name beats a nickname.
    if (s) s -= Math.min(i, 5);
    if (s > best) best = s;
  }
  return best;
};

/**
 * Everyone whose name has every word typed, best first. Typos are only
 * forgiven when nothing matches as typed or by nickname, so a name spelled
 * right never drags in its neighbours.
 */
export function findNames<T extends NameEntry>(
  entries: readonly T[],
  query: string,
  limit = 8,
): NameHit<T>[] {
  const typed = nameWords(query).slice(0, 6);
  if (typed.length === 0) return [];
  const variants = typed.map((w) => new Set(nameVariants(w)));
  const pass = (typos: boolean) => {
    const found: (NameHit<T> & { score: number })[] = [];
    for (const entry of entries) {
      let total = 0;
      let worst = 100;
      for (let i = 0; i < typed.length; i++) {
        const s = wordScore(typed[i]!, variants[i]!, entry.words, typos);
        if (s === 0) {
          worst = 0;
          break;
        }
        total += s;
        if (s < worst) worst = s;
      }
      if (worst === 0) continue;
      found.push({
        entry,
        score: total,
        match: worst > 50 ? 'exact' : worst > 25 ? 'nickname' : 'typo',
      });
    }
    return found;
  };
  let found = pass(false);
  if (found.length === 0) found = pass(true);
  return found
    .sort((a, b) => b.score - a.score || a.entry.rank - b.entry.rank)
    .slice(0, limit)
    .map(({ entry, match }) => ({ entry, match }));
}
