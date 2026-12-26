/**
 * What another Android app shared: which of its text is a link, and whether
 * that link is somebody's profile. Apps are loose about where they put
 * things: Chrome sends the address in `text`, others in `url`, LinkedIn a
 * sentence with the address at the end.
 */
import { guessContactKind } from './people.js';

export interface SharedIn {
  title?: string;
  text?: string;
  url?: string;
}

export interface ReadShare {
  /** Without tracking parameters. */
  url: string | null;
  title: string;
  /** What's left of the text once the link is taken out. */
  text: string;
  /** The link is someone's profile (LinkedIn, Instagram…). */
  profile: boolean;
  /** A name guessed from the profile's address, e.g. linkedin.com/in/jane-doe-1a2b3c. */
  name: string | null;
}

const LINK = /https?:\/\/[^\s<>"']+/i;
const TRACKING = /^(utm_.+|fbclid|gclid|igsh(id)?|mc_[ce]id|si|trk|ref_src|ref_url)$/i;

/** The address as you'd keep it: no tracking, and no query at all on a profile. */
export function cleanLink(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.replace(/[).,;:!?\]]+$/, ''));
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (guessContactKind(u.origin + u.pathname) === 'social') {
    u.search = '';
    u.hash = '';
  } else {
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  }
  return u.href;
}

function linkedInName(url: string): string | null {
  const slug = /linkedin\.com\/in\/([^/?#]+)/i.exec(url)?.[1];
  if (!slug) return null;
  let words: string[];
  try {
    words = decodeURIComponent(slug).split('-');
  } catch {
    return null;
  }
  // The id LinkedIn adds at the end has digits in it. One word alone is a handle.
  words = words.filter((w) => w && !/\d/.test(w));
  if (words.length < 2) return null;
  return words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
}

export function readShare(input: SharedIn): ReadShare {
  const title = (input.title ?? '').trim();
  const raw = (input.text ?? '').trim();
  const found = LINK.exec((input.url ?? '').trim())?.[0] ?? LINK.exec(raw)?.[0] ?? null;
  const url = found ? cleanLink(found) : null;
  let text = found && url ? raw.replace(found, '').trim() : raw;
  if (text === title) text = '';
  const profile = !!url && guessContactKind(url) === 'social';
  return { url, title, text, profile, name: url ? linkedInName(url) : null };
}
