import { formatDayRange } from './trips.js';

/**
 * The texts the network screens draft for you. Plain templates, no AI: you
 * read them, tweak them and send them yourself.
 */

/** Asking someone you know for an intro. */
export function introAskText(o: {
  bridgeFirst: string;
  targetName: string;
  targetFirst: string;
  /** The company or group you're trying to reach, if the ask is about one. */
  about?: string | null;
  /** How you think they know each other, e.g. "worked together at Figma". */
  link?: string | null;
}): string {
  const where = o.about ? ` at ${o.about}` : '';
  const how = o.link ? ` (I think you ${o.link})` : '';
  return `Hey ${o.bridgeFirst}! Hope you're doing well. I'd love to connect with ${o.targetName}${where}${how}. Would you be up for introducing us? Happy to send a short blurb you can forward, and no worries at all if it's not a good time.`;
}

/** Asking a friend in the CRM directly, when you already know someone there. */
export function directAskText(o: { first: string; about: string }): string {
  return `Hey ${o.first}! Hope all's well. I've been thinking about ${o.about} and you were the first person who came to mind. Any chance you'd have 20 minutes for a coffee or a call in the next couple of weeks?`;
}

/** "I'll be in your city." */
export function tripText(o: {
  first: string;
  city: string;
  startOn?: string | null;
  endOn?: string | null;
}): string {
  const when = o.startOn ? ` ${formatDayRange(o.startOn, o.endOn)}` : ' soon';
  return `Hey ${o.first}! I'll be in ${o.city}${when}. Any chance you're free for a coffee or a drink while I'm there? Would love to catch up.`;
}

export const GATHERING_KINDS = ['dinner', 'drinks', 'brunch', 'BBQ', 'game night', 'walk'] as const;
export type GatheringKind = (typeof GATHERING_KINDS)[number];

/** "Ana, Ben and Cal". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The group invite for a gathering. */
export function inviteText(o: {
  kind: string;
  firstNames: string[];
  when?: string | null;
  where?: string | null;
}): string {
  const kind = o.kind || 'dinner';
  const article = /^[aeiou]/i.test(kind) ? 'an' : 'a';
  const when = o.when?.trim() ? ` ${o.when.trim()}` : '';
  const where = o.where?.trim() ? ` at ${o.where.trim()}` : '';
  const hi = o.firstNames.length ? `Hey ${joinNames(o.firstNames)}! ` : 'Hey all! ';
  return `${hi}It's been way too long. I'm putting together ${article} small ${kind}${when}${where} with a few people I think you'd all enjoy. Are you in? Let me know what works and I'll sort out the details.`;
}
