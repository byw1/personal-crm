'use client';

import { useEffect, useState } from 'react';
import { Keys } from './commands/palette';
import { NAV_ITEMS } from './nav-items';

/**
 * Every keyboard shortcut, for the Help page. The `?` overlay lists what the
 * current page has registered; this lists all of them, page ones included.
 * Keep it in step with the `shortcut:` entries in the app (see docs/app-shell.md).
 */
const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: 'Everywhere',
    keys: [
      ['mod+k', 'Search and commands'],
      ['/', 'Search this page'],
      ['?', 'Shortcuts for this page'],
      ['c', 'New person'],
      ['mod+z', 'Undo the last delete or touch'],
      ['j', 'Next row in a list'],
      ['k', 'Previous row in a list'],
    ],
  },
  {
    title: 'Go to',
    keys: NAV_ITEMS.filter((n) => n.shortcut).map((n) => [n.shortcut!, n.label]),
  },
  {
    title: 'On someone’s page',
    keys: [
      ['l', 'Log a touch'],
      ['n', 'Add a note'],
      ['t', 'Something to talk about next time'],
      ['e', 'Edit'],
      ['s', 'Star or unstar'],
    ],
  },
  {
    title: 'On a company’s page',
    keys: [
      ['e', 'Edit'],
      ['n', 'Add a note'],
    ],
  },
];

export function HelpShortcuts() {
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.userAgent)), []);
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      {GROUPS.map((g) => (
        <section key={g.title}>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {g.title}
          </h3>
          <ul className="space-y-1.5 text-sm">
            {g.keys.map(([k, label]) => (
              <li key={k + label} className="flex items-center justify-between gap-3">
                <span>{label}</span>
                <Keys shortcut={k} mac={mac} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
