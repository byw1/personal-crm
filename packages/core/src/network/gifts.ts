/**
 * Gift and occasion ideas pulled from what you've written about someone:
 * notes, their summary, talking points and what you talked about. Each idea
 * points back at the line it came from, so you can judge it. Nothing leaves
 * the server and nothing is guessed from outside the CRM.
 */

export interface GiftSource {
  text: string;
  /** Where it came from: "note", "summary", "touch", "talking point". */
  kind: string;
  at?: Date | null;
}

export interface GiftIdea {
  topic: string;
  ideas: string[];
  /** The sentence it came from, trimmed. */
  quote: string;
  kind: string;
  at: Date | null;
  /** True for "avoid" facts (allergies, doesn't drink) rather than ideas. */
  caution?: boolean;
}

interface Topic {
  topic: string;
  match: RegExp;
  ideas: string[];
  caution?: boolean;
}

const TOPICS: Topic[] = [
  {
    topic: 'Coffee',
    match: /\b(coffee|espresso|latte|pour[- ]?over|aeropress)\b/i,
    ideas: ['A bag of beans from a local roaster', 'A nice pour-over set or mug'],
  },
  {
    topic: 'Tea',
    match: /\b(tea|matcha|oolong|chai)\b/i,
    ideas: ['A tea sampler', 'A good teapot or matcha whisk'],
  },
  {
    topic: 'Wine',
    match: /\b(wine|natty|natural wine|sommelier|pinot|cabernet|riesling|champagne)\b/i,
    ideas: ['A bottle from a region they love', 'A wine club month or tasting'],
  },
  {
    topic: 'Whisky and spirits',
    match: /\b(whisk(e)?y|bourbon|scotch|mezcal|tequila|gin|cocktails?)\b/i,
    ideas: ['A bottle of something small-batch', 'A cocktail kit or nice glasses'],
  },
  {
    topic: 'Beer',
    match: /\b(beer|ipa|brewery|homebrew(ing)?|stout)\b/i,
    ideas: ['A mixed pack from a local brewery', 'A brewery tour'],
  },
  {
    topic: 'Cooking',
    match: /\b(cook(ing)?|chef|recipes?|kitchen|sourdough|bak(e|ing)|pasta)\b/i,
    ideas: ['A cookbook from a chef they like', 'A good knife, pan or specialty ingredient'],
  },
  {
    topic: 'Food',
    match:
      /\b(foodie|restaurants?|sushi|ramen|tacos|bbq|barbecue|pizza|chocolate|spicy|hot sauce)\b/i,
    ideas: [
      'Dinner at a place they have been wanting to try',
      'A box of something they love (hot sauce, chocolate)',
    ],
  },
  {
    topic: 'Reading',
    match: /\b(books?|reading|novels?|kindle|book club|sci-?fi|poetry)\b/i,
    ideas: ['A book you think they would love, with a note inside', 'A bookshop gift card'],
  },
  {
    topic: 'Running',
    match:
      /\b(running|runner|marathon|half[- ]marathon|5k|10k|ultramarathon|trail run(s|ning)?)\b/i,
    ideas: ['Running socks or a good cap', 'A race entry or recovery gear'],
  },
  {
    topic: 'Cycling',
    match: /\b(cycl(ing|ist)|bike|biking|peloton|gravel ride)\b/i,
    ideas: ['Bike lights or a saddle bag', 'A café ride together'],
  },
  {
    topic: 'Climbing',
    match: /\b(climb(ing|er)?|boulder(ing)?)\b/i,
    ideas: ['A chalk bag or brush set', 'A gym day pass to climb together'],
  },
  {
    topic: 'Hiking and outdoors',
    match: /\b(hik(e|ing)|camping|backpacking|outdoors|national parks?|trail)\b/i,
    ideas: [
      'A trail map or guidebook for a place on their list',
      'A good headlamp or water bottle',
    ],
  },
  {
    topic: 'Skiing and snowboarding',
    match: /\b(ski(ing)?|snowboard(ing)?|backcountry)\b/i,
    ideas: ['Goggles or a neck gaiter', 'A lift ticket for a day together'],
  },
  {
    topic: 'Surfing and water',
    match: /\b(surf(ing)?|sailing|kayak(ing)?|paddle ?board|swim(ming)?|diving|scuba)\b/i,
    ideas: ['Wax, a dry bag or a towel poncho', 'A lesson or rental day'],
  },
  {
    topic: 'Yoga and fitness',
    match: /\b(yoga|pilates|crossfit|gym|lifting|weights|workout)\b/i,
    ideas: ['A class pack at a studio near them', 'A good mat or water bottle'],
  },
  {
    topic: 'Golf',
    match: /\b(golf(ing|er)?)\b/i,
    ideas: ['A sleeve of nice balls', 'A round at a course they want to play'],
  },
  {
    topic: 'Tennis and racket sports',
    match: /\b(tennis|pickleball|padel|squash|badminton)\b/i,
    ideas: ['A can of balls and grip tape', 'Court time together'],
  },
  {
    topic: 'Sports fan',
    match:
      /\b(nba|nfl|mlb|nhl|premier league|soccer|football|basketball|baseball|hockey|f1|formula 1|world cup)\b/i,
    ideas: ['Tickets to a game', 'Team merch or a jersey'],
  },
  {
    topic: 'Music',
    match: /\b(music|vinyl|record collection|concerts?|gigs?|band|jazz|festival|spotify)\b/i,
    ideas: ['A record from an artist they love', 'Tickets to a show'],
  },
  {
    topic: 'Playing music',
    match: /\b(guitar|piano|drums|violin|bass|ukulele|synth|singing|choir)\b/i,
    ideas: ['Strings, picks or sheet music', 'A lesson with a teacher they would like'],
  },
  {
    topic: 'Photography',
    match: /\b(photograph(y|er)|camera|film camera|35mm|leica|fuji)\b/i,
    ideas: ['A few rolls of film or a camera strap', 'A photo book of their shots'],
  },
  {
    topic: 'Art and design',
    match: /\b(paint(ing)?|draw(ing)?|sketch(ing)?|ceramics|pottery|museums?|galleries|gallery)\b/i,
    ideas: ['Museum membership or a gallery visit', 'Nice sketchbook or art supplies'],
  },
  {
    topic: 'Gardening and plants',
    match: /\b(garden(ing)?|plants?|succulents?|bonsai|flowers)\b/i,
    ideas: ['A plant for their space', 'Good gardening gloves or seeds'],
  },
  {
    topic: 'Travel',
    match: /\b(travel(l?ing)?|trip to|backpack(ing)? through|passport|wanderlust)\b/i,
    ideas: ['A guidebook for their next trip', 'A packing cube set or travel adapter'],
  },
  {
    topic: 'Gaming',
    match: /\b(gam(ing|er)|video games?|nintendo|switch|playstation|xbox|steam)\b/i,
    ideas: ['A game on their wishlist', 'A gift card for their platform'],
  },
  {
    topic: 'Board games and puzzles',
    match: /\b(board games?|chess|catan|puzzles?|crosswords?|d&d|dungeons)\b/i,
    ideas: ['A new board game to play together', 'A nice puzzle or chess set'],
  },
  {
    topic: 'Movies and TV',
    match: /\b(movies?|films?|cinema|tv shows?|netflix|a24)\b/i,
    ideas: ['Tickets to a screening', 'A film book or poster'],
  },
  {
    topic: 'Tech and gadgets',
    match: /\b(gadgets?|mechanical keyboard|3d print(ing|er)|raspberry pi|drones?)\b/i,
    ideas: ['A gadget they have mentioned', 'A cool desk accessory'],
  },
  {
    topic: 'Dogs',
    match: /\b(dogs?|puppy|pup)\b/i,
    ideas: ['A toy or treats for their dog', 'A custom pet portrait'],
  },
  {
    topic: 'Cats',
    match: /\b(cats?|kitten)\b/i,
    ideas: ['A toy or treats for their cat', 'A custom pet portrait'],
  },
  {
    topic: 'Kids and family',
    match: /\b(new baby|newborn|pregnan(t|cy)|toddler|kids?)\b/i,
    ideas: ['Something for the kids (a book they would love)', 'A meal delivery for a busy week'],
  },
  {
    topic: 'Home',
    match: /\b(new (house|home|place|apartment)|moved into|renovat(ing|ion)|housewarming)\b/i,
    ideas: ['A housewarming plant or candle', 'Something local to their new neighbourhood'],
  },
  {
    topic: 'Learning',
    match: /\b(learning|studying|degree|mba|phd|spanish|french|japanese|italian)\b/i,
    ideas: ['A book or course on what they are learning', 'A nice notebook and pen'],
  },
  {
    topic: 'Wellness',
    match: /\b(meditat(e|ion)|sauna|spa|massage|journaling)\b/i,
    ideas: ['A spa or sauna visit', 'A good journal or meditation app subscription'],
  },
  // Things to keep in mind, not to buy.
  {
    topic: 'Allergies and diet',
    match:
      /\b(allerg(y|ic|ies)|gluten[- ]free|celiac|vegan|vegetarian|lactose|nut[- ]free|kosher|halal)\b/i,
    ideas: ['Keep it in mind for food gifts and dinners'],
    caution: true,
  },
  {
    topic: 'Not drinking',
    match: /\b(doesn'?t drink|sober|not drinking|quit drinking|teetotal)\b/i,
    ideas: ['Skip alcohol; try a nice non-alcoholic option'],
    caution: true,
  },
];

/** Lines that say what someone likes or wants, even without a known topic. */
const CUE =
  /\b(loves?|likes?|into|obsessed with|fan of|favou?rite|wants?|wanted|wishlist|wish list|has been wanting|dreams? of|collects?|hobby|hobbies|passionate about|training for|learning|getting into)\b/i;

function sentences(text: string): string[] {
  return text
    .replace(/@\[([^\]]+)\]\((?:per|co)_[a-z0-9]+\)/gi, '$1') // mentions read as names
    .replace(/[#*_`>]/g, '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
}

/** The sentence, or for a long one the stretch around what matched. */
function trimQuote(s: string, at = 0): string {
  if (s.length <= 160) return s;
  const start = Math.max(0, Math.min(at - 60, s.length - 150));
  const cut = s.slice(start, start + 150).trim();
  return `${start > 0 ? '…' : ''}${cut}${start + 150 < s.length ? '…' : ''}`;
}

/** At most this many topics from one sentence, so a long note doesn't fill the list. */
const PER_SENTENCE = 2;

/**
 * Ideas from what you've written, newest source first, one per topic, at most
 * `limit`. A line with a "likes/wants" cue but no known topic becomes an idea
 * of its own, quoting the line.
 */
export function giftIdeas(sources: GiftSource[], limit = 4): GiftIdea[] {
  const sorted = [...sources].sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
  const byTopic = new Map<string, GiftIdea>();
  const loose: GiftIdea[] = [];
  for (const src of sorted) {
    for (const s of sentences(src.text)) {
      let matched = false;
      let taken = 0;
      for (const t of TOPICS) {
        const m = t.match.exec(s);
        if (!m) continue;
        matched = true;
        if (byTopic.has(t.topic) || (taken >= PER_SENTENCE && !t.caution)) continue;
        if (!t.caution) taken++;
        byTopic.set(t.topic, {
          topic: t.topic,
          ideas: t.ideas,
          quote: trimQuote(s, m.index),
          kind: src.kind,
          at: src.at ?? null,
          ...(t.caution ? { caution: true } : {}),
        });
      }
      if (!matched && CUE.test(s) && loose.length < 3) {
        loose.push({
          topic: 'From your notes',
          ideas: ['Something tied to this'],
          quote: trimQuote(s),
          kind: src.kind,
          at: src.at ?? null,
        });
      }
    }
  }
  const ideas = [...byTopic.values()];
  const cautions = ideas.filter((i) => i.caution);
  const rest = ideas.filter((i) => !i.caution);
  return [...rest, ...loose].slice(0, limit).concat(cautions);
}

/** A line for the milestone, if it is one: "Turning 40". */
export function milestone(kind: string, age: number | null): string | null {
  if (!age) return null;
  if (kind === 'birthday' && (age % 10 === 0 || age === 18 || age === 21 || age === 25))
    return `Turning ${age}, a big one`;
  if (kind === 'anniversary' && (age % 5 === 0 || age === 1)) return `${age} years, a milestone`;
  return null;
}
