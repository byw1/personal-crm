'use client';

import { useMemo, useEffect } from 'react';
import { useRegisterCommands } from './provider';
import { pushRecent } from './recents';
import type { Command, PageCommand } from './types';

/**
 * Lets a server component add commands for its page:
 *
 *   <PageCommands id="person" commands={[{ id: 'edit', title: 'Edit', shortcut: 'e', href }]} />
 *
 * `recent` also records the page in the palette's Recent list.
 */
export function PageCommands({
  id,
  commands,
  recent,
}: {
  id: string;
  commands: PageCommand[];
  recent?: { href: string; title: string; subtitle?: string | null };
}) {
  const resolved = useMemo(
    () =>
      commands.map((pc): Command => ({
        id: `${id}:${pc.id}`,
        title: pc.title,
        group: pc.group ?? 'This page',
        keywords: pc.keywords,
        shortcut: pc.shortcut,
        href: pc.action || pc.focus ? undefined : pc.href,
        run: async (ctx) => {
          if (pc.focus) return focusTarget(pc.focus);
          if (pc.action) {
            const r = await pc.action();
            if (r) ctx.toast(r);
            if (pc.then) ctx.navigate(pc.then);
          }
        },
      })),
    [id, commands],
  );
  useRegisterCommands(`page:${id}`, resolved);

  useEffect(() => {
    if (recent) pushRecent(recent);
  }, [recent?.href, recent?.title]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

/** Focus a field, or open a disclosure / click a button, then focus its text box or first field. */
export function focusTarget(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
  if (el.matches('input, textarea, select, [contenteditable]')) {
    el.focus();
    return;
  }
  if (el.matches('details')) (el as HTMLDetailsElement).open = true;
  else if (el.matches('button')) el.click();
  requestAnimationFrame(() => {
    const scope = el.matches('button') ? (el.closest('section') ?? el.parentElement) : el;
    const field =
      scope?.querySelector<HTMLElement>('textarea') ??
      scope?.querySelector<HTMLElement>('input:not([type=hidden]), select');
    field?.focus();
  });
}
