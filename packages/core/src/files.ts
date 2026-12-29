/**
 * Files and photos on people and notes: limits, kinds and names, for both
 * sides. Its own entry (`@crm/core/files`), since `shared` loads on every page.
 */

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_THUMB_BYTES = 300 * 1024;
/** Photos are made this big at most (long side) before they're uploaded. */
export const MAX_PHOTO_SIDE = 2560;
export const THUMB_SIDE = 480;

const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/**
 * What a file really is, from its first bytes, for the kinds the app opens in
 * the browser. Null for everything else, which is only ever downloaded.
 */
export function sniffMime(b: Uint8Array): string | null {
  if (starts(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts(b, [0x89, ...ascii('PNG\r\n'), 0x1a, 0x0a])) return 'image/png';
  if (starts(b, ascii('GIF87a')) || starts(b, ascii('GIF89a'))) return 'image/gif';
  if (starts(b, ascii('RIFF')) && starts(b, ascii('WEBP'), 8)) return 'image/webp';
  if (starts(b, ascii('%PDF-'))) return 'application/pdf';
  return null;
}

const INLINE = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf']);

/** Safe to open in the browser on our own address. Never HTML or SVG: they can run scripts. */
export const opensInBrowser = (mime: string) => INLINE.has(mime);

/** A file name safe to store, show and save under: no folders, no control characters. */
export function cleanFileName(raw: string, fallback = 'File'): string {
  const base = raw.split(/[/\\]/).pop() ?? '';
  // Direction overrides can make "gpj.exe" read as "exe.jpg".
  // eslint-disable-next-line no-control-regex
  const name = base
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim();
  if (!name || /^\.+$/.test(name)) return fallback;
  if (name.length <= 150) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
  return name.slice(0, 150 - ext.length) + ext;
}

/** "840 KB", "2.4 MB". */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1).replace(/\.0$/, '')} MB`;
  return `${(n / 1024 ** 3).toFixed(1).replace(/\.0$/, '')} GB`;
}
