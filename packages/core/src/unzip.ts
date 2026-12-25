/**
 * Reads .zip files in the browser or on the server, one entry at a time.
 * Only the table of contents and the entries asked for are read, so a
 * WhatsApp export with gigabytes of videos in it costs no more than its text.
 */

export class ZipError extends Error {}

export interface ZipEntry {
  name: string;
  /** Unpacked size in bytes, as the zip states it. */
  size: number;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
}

/** The most one entry may unpack to: far past any chat or sheet, short of a zip bomb. */
export const MAX_ENTRY_BYTES = 200 * 1024 * 1024;

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const slice = async (file: Blob, from: number, to: number) =>
  new Uint8Array(await file.slice(from, to).arrayBuffer());

async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new ZipError('A file inside that zip is too big to read.');
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Does this file start like a zip? (.zip and .xlsx both do.) */
export async function isZip(file: Blob): Promise<boolean> {
  const b = await slice(file, 0, 4);
  return b.length === 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;
}

/** The files in a zip. Throws `ZipError` when it isn't one, or is damaged. */
export async function openZip(file: Blob, limit = MAX_ENTRY_BYTES): Promise<ZipEntry[]> {
  // The end record is in the last 22 bytes, or earlier when there's a comment (up to 64 KB).
  const tailAt = Math.max(0, file.size - 22 - 0xffff);
  const tail = await slice(file, tailAt, file.size);
  const tv = view(tail);
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError('That zip file is damaged or isn’t a zip.');
  const count = tv.getUint16(end + 10, true);
  const dirSize = tv.getUint32(end + 12, true);
  const dirAt = tv.getUint32(end + 16, true);
  if (dirAt === 0xffffffff || count === 0xffff)
    throw new ZipError('That zip is too big. Export it again without media.');
  const dir = await slice(file, dirAt, dirAt + dirSize);
  const dv = view(dir);
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= dir.length; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new ZipError('That zip file is damaged.');
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const packed = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localAt = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(dir.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const bytes = async () => {
      if (flags & 1) throw new ZipError('That zip has a password on it.');
      if (size > limit) throw new ZipError('A file inside that zip is too big to read.');
      const head = await slice(file, localAt, localAt + 30);
      if (head.length < 30 || view(head).getUint32(0, true) !== 0x04034b50)
        throw new ZipError('That zip file is damaged.');
      const from = localAt + 30 + view(head).getUint16(26, true) + view(head).getUint16(28, true);
      const data = await slice(file, from, from + packed);
      if (method === 0) return data;
      if (method !== 8) throw new ZipError('That zip uses a format this can’t read.');
      try {
        return await inflate(data, limit);
      } catch (err) {
        if (err instanceof ZipError) throw err;
        throw new ZipError('That zip file is damaged.');
      }
    };
    entries.push({ name, size, bytes, text: async () => new TextDecoder().decode(await bytes()) });
  }
  return entries;
}
