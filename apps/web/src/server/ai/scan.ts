/**
 * Scan: read a photo of a business card, a conference badge or a LinkedIn
 * screenshot into the fields of a new person. Nothing is saved here; the
 * fields go into the New person form for you to check first.
 */
import { z } from 'zod';
import type { PastedContact } from '@crm/core/shared';
import { AiError, parseJson, type Complete, type CompleteRequest } from './client';

const nullableString = { anyOf: [{ type: 'string' }, { type: 'null' }] };

const SCAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'found',
    'firstName',
    'lastName',
    'company',
    'title',
    'email',
    'phone',
    'link',
    'city',
    'note',
  ],
  properties: {
    found: { type: 'boolean', description: 'False when the picture shows no person’s details.' },
    firstName: nullableString,
    lastName: nullableString,
    company: nullableString,
    title: nullableString,
    email: nullableString,
    phone: nullableString,
    link: nullableString,
    city: nullableString,
    note: nullableString,
  },
};

const s = z.string().nullable();
const ScanAnswer = z.object({
  found: z.boolean(),
  firstName: s,
  lastName: s,
  company: s,
  title: s,
  email: s,
  phone: s,
  link: s,
  city: s,
  note: s,
});

const SYSTEM = `You read a photo someone took to add a person to their personal CRM: usually a business card, a conference badge, a LinkedIn profile screenshot, an email signature or a name tag. Pull out that one person's details exactly as printed.
- firstName / lastName: split the person's name. Not the company's name.
- company and title: their employer and job title, if shown. For LinkedIn, the current role in the headline or Experience.
- email, phone: as printed. If several phones, prefer mobile.
- link: their LinkedIn profile URL or personal website if shown (with linkedin.com/in/… when visible).
- city: their city if shown (e.g. from the address or LinkedIn location), just the city name.
- note: one short line of anything else worth remembering from the picture (e.g. a badge's "Speaker" ribbon, a LinkedIn "About" theme). Null if nothing.
Use null for anything not visible. Never guess or invent details. If the picture doesn't show a person's details, set found to false.`;

const MEDIA = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;
type Media = (typeof MEDIA)[number];

/** Largest picture accepted, as base64 characters (about 3.75 MB of image). */
export const MAX_SCAN_BASE64 = 5_000_000;

/** Split a data: URL into its media type and base64 body, or fail readably. */
export function readDataUrl(dataUrl: string): NonNullable<CompleteRequest['image']> {
  const m = dataUrl.match(/^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new AiError('That doesn’t look like a picture. Try a photo or screenshot.');
  const mediaType = m[1] as Media;
  if (!MEDIA.includes(mediaType)) {
    throw new AiError('Use a JPEG, PNG or WebP picture.');
  }
  if (m[2]!.length > MAX_SCAN_BASE64)
    throw new AiError('That picture is too big. Try a smaller one.');
  return { mediaType, data: m[2]! };
}

export interface ScanReading extends PastedContact {
  note: string | null;
}

/** Read a picture with Claude into person fields. */
export async function scanContact(complete: Complete, dataUrl: string): Promise<ScanReading> {
  const image = readDataUrl(dataUrl);
  const text = await complete({
    system: SYSTEM,
    prompt: 'Read this person’s details from the picture.',
    image,
    schema: SCAN_SCHEMA,
    maxTokens: 1500,
    effort: 'low',
  });
  const parsed = ScanAnswer.safeParse(parseJson(text));
  if (!parsed.success)
    throw new AiError('Claude’s answer wasn’t in the expected shape. Try again.');
  const a = parsed.data;
  const clean = (v: string | null, max = 200) => {
    const t = v?.trim();
    return t ? t.slice(0, max) : null;
  };
  if (!a.found || !clean(a.firstName)) {
    throw new AiError('Couldn’t find a name in that picture. Try a closer, sharper photo.');
  }
  const email = clean(a.email);
  return {
    firstName: clean(a.firstName, 80)!,
    lastName: clean(a.lastName, 80),
    company: clean(a.company),
    title: clean(a.title),
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
    phone: clean(a.phone, 40),
    link: clean(a.link, 300),
    city: clean(a.city, 80),
    note: clean(a.note, 300),
  };
}
