import {
  formatBytes,
  MAX_FILE_BYTES,
  MAX_PHOTO_SIDE,
  MAX_THUMB_BYTES,
  THUMB_SIDE,
} from '@crm/core/shared';

/**
 * Sending files from the browser. Photos are made smaller here first, since
 * every backup holds a copy of every file, and each picture gets a small
 * version for the page to show.
 */

async function drawJpeg(img: ImageBitmap, side: number, quality: number): Promise<Blob | null> {
  const scale = Math.min(1, side / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  // JPEG has no see-through; without this a transparent PNG turns black.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
}

const isPhoto = (f: File) =>
  /^image\/(jpeg|hei[cf])$/i.test(f.type) || /\.(jpe?g|hei[cf])$/i.test(f.name);

/** The file to send and its small picture. Anything that isn't a picture is left as it is. */
async function prepare(file: File): Promise<{ file: File; thumb: Blob | null }> {
  if (!isPhoto(file) && !/^image\/(png|gif|webp)$/.test(file.type)) return { file, thumb: null };
  let img: ImageBitmap;
  try {
    img = await createImageBitmap(file);
  } catch {
    // This browser can't open it (HEIC outside Safari). Keep it as a file.
    return { file, thumb: null };
  }
  try {
    const thumb = await drawJpeg(img, THUMB_SIDE, 0.8);
    let out = file;
    // Screenshots and drawings (PNG) stay exact; only photos are redone.
    const heic = !/^image\/jpeg$/i.test(file.type) && !/\.jpe?g$/i.test(file.name);
    if (isPhoto(file) && (heic || Math.max(img.width, img.height) > MAX_PHOTO_SIDE)) {
      const jpeg = await drawJpeg(img, MAX_PHOTO_SIDE, 0.85);
      if (jpeg && (heic || jpeg.size < file.size)) {
        out = new File([jpeg], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' });
      }
    }
    return { file: out, thumb: thumb && thumb.size <= MAX_THUMB_BYTES ? thumb : null };
  } finally {
    img.close();
  }
}

export type FileHome = { personId: string } | { noteId: string };

async function sendFile(home: FileHome, original: File): Promise<string | null> {
  const { file, thumb } = await prepare(original);
  if (file.size > MAX_FILE_BYTES) {
    return `${original.name} is ${formatBytes(file.size)}. Files can be up to ${formatBytes(MAX_FILE_BYTES)}.`;
  }
  const form = new FormData();
  for (const [k, v] of Object.entries(home)) form.set(k, v);
  form.set('file', file, file.name);
  if (thumb) form.set('thumb', thumb, 'thumb.jpg');
  try {
    const res = await fetch('/api/files', { method: 'POST', body: form });
    if (res.ok) return null;
    const why = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
    return `Couldn’t add ${original.name}. ${why ?? 'Try again.'}`;
  } catch {
    return `Couldn’t add ${original.name}. The app can’t be reached right now.`;
  }
}

/** Sends files one at a time. Returns what went wrong, if anything. */
export async function uploadFiles(home: FileHome, files: File[]): Promise<string[]> {
  const problems: string[] = [];
  for (const f of files) {
    const problem = await sendFile(home, f);
    if (problem) problems.push(problem);
  }
  return problems;
}
