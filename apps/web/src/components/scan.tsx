'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { mergePasted, parseScannedText, type PastedContact } from '@crm/core/shared';
import { scanImageAction } from '@/server/intake-actions';
import { Spinner, buttonClass } from './ui';

/** What a scan found: the person's fields, plus a line to keep as a note. */
export type ScanResult = PastedContact & { note: string | null };

export type ScanOutcome =
  | { ok: true; reading: ScanResult; via: 'qr' | 'ai' | 'both'; preview: string }
  | { ok: false; error: string; preview: string | null };

/** Longest side of the picture sent to Claude and searched for a QR code. */
const MAX_SIDE = 1600;

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Couldn’t open that picture. Try a JPEG or PNG.'));
    };
    img.src = url;
  });
}

/** Shrink the picture in the browser: a smaller upload and a faster QR search. */
async function prepare(file: Blob): Promise<{ dataUrl: string; pixels: ImageData }> {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser can’t read pictures.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.85), pixels: ctx.getImageData(0, 0, w, h) };
}

async function findQr(pixels: ImageData): Promise<string | null> {
  try {
    const { default: jsQR } = await import('jsqr');
    const code = jsQR(pixels.data, pixels.width, pixels.height, {
      inversionAttempts: 'attemptBoth',
    });
    return code?.data?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Read a picture: a QR code on it is decoded right here in the browser
 * (badges, vCard codes, LinkedIn QR); with AI scan on, Claude reads the
 * printed text too. The two are combined, Claude's reading first.
 */
export async function scanPicture(file: Blob, ai: boolean): Promise<ScanOutcome> {
  let prepared;
  try {
    prepared = await prepare(file);
  } catch (err) {
    return { ok: false, error: (err as Error).message, preview: null };
  }
  const preview = prepared.dataUrl;
  const qrText = await findQr(prepared.pixels);
  const fromQr = qrText ? parseScannedText(qrText) : null;
  const qrNote = qrText && !fromQr?.firstName && !fromQr?.link ? qrText.slice(0, 300) : null;

  if (ai) {
    const res = await scanImageAction(prepared.dataUrl);
    if (res.ok) {
      const merged = fromQr ? mergePasted(res.value, fromQr) : res.value;
      return {
        ok: true,
        reading: { ...merged, note: res.value.note ?? qrNote },
        via: fromQr?.firstName ? 'both' : 'ai',
        preview,
      };
    }
    if (fromQr?.firstName) {
      return { ok: true, reading: { ...fromQr, note: null }, via: 'qr', preview };
    }
    return { ok: false, error: res.error, preview };
  }
  if (fromQr && (fromQr.firstName || fromQr.link || fromQr.email)) {
    return { ok: true, reading: { ...fromQr, note: null }, via: 'qr', preview };
  }
  return {
    ok: false,
    error: qrText
      ? 'Found a QR code, but it doesn’t hold contact details.'
      : 'No QR code found. Turn on “Scan cards and badges” in Settings → AI to read printed cards and screenshots, or paste the text instead.',
    preview,
  };
}

/**
 * A "Scan" button: opens the camera on a phone, a file picker on a Mac. A
 * picture pasted (⌘V) or dropped on the page while it's showing is scanned too.
 */
export function ScanButton({
  ai,
  onResult,
  label = 'Scan a card or badge',
  className = buttonClass,
  listenForPaste = true,
}: {
  ai: boolean;
  onResult: (outcome: ScanOutcome) => void;
  label?: string;
  className?: string;
  listenForPaste?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  const run = useCallback(
    async (file: Blob) => {
      setBusy(true);
      try {
        onResultRef.current(await scanPicture(file, ai));
      } finally {
        setBusy(false);
        if (input.current) input.current.value = '';
      }
    },
    [ai],
  );

  useEffect(() => {
    if (!listenForPaste) return;
    const imageFrom = (items: DataTransferItemList | undefined) => {
      for (const item of Array.from(items ?? [])) {
        if (item.kind === 'file' && item.type.startsWith('image/')) return item.getAsFile();
      }
      return null;
    };
    const onPaste = (e: ClipboardEvent) => {
      const file = imageFrom(e.clipboardData?.items);
      if (file) {
        e.preventDefault();
        void run(file);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (Array.from(e.dataTransfer?.items ?? []).some((i) => i.type.startsWith('image/')))
        e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      const file = imageFrom(e.dataTransfer?.items);
      if (file) {
        e.preventDefault();
        void run(file);
      }
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [listenForPaste, run]);

  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={() => input.current?.click()}
        aria-busy={busy}
      >
        {busy ? <Spinner /> : <CameraIcon />}
        <span>{busy ? 'Reading…' : label}</span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose a picture to scan"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void run(f);
        }}
      />
    </>
  );
}

function CameraIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h1.8l1.2-1.8h5l1.2 1.8h1.8A1.5 1.5 0 0 1 17 7.5v7A1.5 1.5 0 0 1 15.5 16h-11A1.5 1.5 0 0 1 3 14.5z" />
      <circle cx="10" cy="10.8" r="2.8" />
    </svg>
  );
}
