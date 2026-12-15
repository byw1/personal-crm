'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useCommands } from './provider';
import { Keys } from './palette';

/** The "?" overlay: every shortcut that works on this page. */
export function ShortcutHelp() {
  const { commands, helpOpen, setHelpOpen } = useCommands();
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.userAgent)), []);
  if (!helpOpen) return null;

  const withKeys = commands.filter((c) => c.shortcut);
  const groups = new Map<string, typeof withKeys>();
  for (const c of withKeys) {
    const g = c.group ?? 'Commands';
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setHelpOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-2xl dark:bg-neutral-900"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Keyboard shortcuts</h2>
          <button
            type="button"
            onClick={() => setHelpOpen(false)}
            className="text-sm text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
          >
            Close
          </button>
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          {[...groups.entries()].map(([group, cs]) => (
            <section key={group}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {group}
              </h3>
              <ul className="space-y-1.5 text-sm">
                {cs.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3">
                    <span>{c.title}</span>
                    <Keys shortcut={c.shortcut!} mac={mac} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <p className="mt-6 text-xs text-neutral-500">
          Shortcuts don’t fire while you’re typing in a field; press Esc to leave it first.{' '}
          <Link href="/help" className="underline" onClick={() => setHelpOpen(false)}>
            All shortcuts and help
          </Link>
        </p>
      </div>
    </div>
  );
}
