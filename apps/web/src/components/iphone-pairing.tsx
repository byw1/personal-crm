'use client';

import { useState, useTransition } from 'react';
import { accentButtonClass, linkButtonClass, quietButtonClass } from '@/components/ui';
import { pairIphoneAction, unpairIphoneAction, type Pairing } from '@/server/mobile-actions';
import { CopyButton } from '@/components/settings-forms';

/** "Pair an iPhone": shows a QR code the iPhone app (or the camera) scans. */
export function PairIphone() {
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [pending, start] = useTransition();
  if (!pairing) {
    return (
      <button
        type="button"
        className={accentButtonClass}
        disabled={pending}
        onClick={() => start(async () => setPairing(await pairIphoneAction()))}
      >
        {pending ? 'Making a code…' : 'Pair an iPhone'}
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <div
        className="h-48 w-48 shrink-0 rounded-lg bg-white p-2"
        role="img"
        aria-label="QR code that pairs the iPhone app"
        // Generated server-side by the qrcode library from the pairing link.
        dangerouslySetInnerHTML={{ __html: pairing.qr }}
      />
      <div className="space-y-3 text-sm">
        <ol className="list-decimal space-y-1 pl-5">
          <li>Open the app on your iPhone and tap Scan code.</li>
          <li>Point it at this code. That’s it: it connects to {pairing.server}.</li>
        </ol>
        <p className="text-neutral-600 dark:text-neutral-400">
          Reading this on the iPhone itself?{' '}
          <a
            className="font-medium text-accent-700 underline dark:text-accent-400"
            href={pairing.link}
          >
            Open in the app
          </a>
          .
        </p>
        <p className="text-neutral-600 dark:text-neutral-400">
          No camera? In the app tap Enter code and paste this: <CopyButton text={pairing.code} />
        </p>
        <p className="text-xs text-neutral-500">
          The code works once and only for this phone. Make another for each device.
        </p>
        <button type="button" className={quietButtonClass} onClick={() => setPairing(null)}>
          Done
        </button>
      </div>
    </div>
  );
}

export function UnpairButton({ id, name }: { id: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={linkButtonClass}
      disabled={pending}
      aria-label={`Sign out ${name}`}
      onClick={() => start(() => unpairIphoneAction(id))}
    >
      {pending ? 'Signing out…' : 'Sign out'}
    </button>
  );
}
