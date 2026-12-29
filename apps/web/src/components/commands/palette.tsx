'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { promptText } from '@/lib/claude-prompts';
import { openInClaude, useClaudeHere } from '../ask-claude';
import { bestScore } from '@/lib/fuzzy';
import { nameIndex, refreshNames, searchNames } from '@/lib/name-index';
import { shortcutLabel } from '@/lib/shortcuts';
import { paletteSearch, quickAddPerson, type PaletteHit } from '@/server/shell-actions';
import { previewActAction, runActAction, type ActPreview } from '@/server/loop-actions';
import { ACT_EXAMPLES, looksLikeAct } from '@crm/core/shared';
import { useCommands } from './provider';
import { pushRecent, readRecents, type Recent } from './recents';
import type { Command } from './types';

/**
 * ⌘K / Ctrl+K: one box to find anyone and do anything. Names come from the
 * copy on this device with each key (lib/name-index.ts); notes, calls,
 * reminders, emails and everything else follow from the server a moment later,
 * below them. Type a command ("new person", "trash") to run it, or a new name
 * and press Enter to add them.
 */

interface Row {
  key: string;
  group: string;
  title: string;
  subtitle?: string | null;
  shortcut?: string;
  perform: () => void | Promise<void>;
  /** Known without the server, so Enter needn't wait for it. */
  ready?: boolean;
}

const GROUP_ORDER = [
  'Do',
  'Recent',
  'People',
  'Companies',
  'Custom fields',
  'Notes',
  'Calls and meetings',
  'Reminders',
  'Emails',
  'To bring up',
  'This page',
  'Go to',
  'Create',
  'Lists',
];
const HIT_GROUP: Record<PaletteHit['kind'], string> = {
  person: 'People',
  company: 'Companies',
  field: 'Custom fields',
  note: 'Notes',
  touch: 'Calls and meetings',
  reminder: 'Reminders',
  email: 'Emails',
  point: 'To bring up',
};
const groupRank = (g: string) => {
  const i = GROUP_ORDER.indexOf(g);
  return i < 0 ? GROUP_ORDER.length : i;
};

export function Palette() {
  const { commands, ctx, paletteOpen, initialQuery } = useCommands();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PaletteHit[]>([]);
  // A bulk command the query reads as ("snooze all Network till January").
  const [act, setAct] = useState<ActPreview | null>(null);
  // The query `hits` answer. Until it catches up with what's typed, Enter
  // waits, so "jane⏎" opens Jane instead of adding a second Jane.
  const [hitsFor, setHitsFor] = useState('');
  const [enterQueued, setEnterQueued] = useState(false);
  const [recents, setRecents] = useState<Recent[]>([]);
  const [names, setNames] = useState(nameIndex);
  // The highlighted row, by key: results that arrive later don't move it.
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fresh = hitsFor === query.trim();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [mac, setMac] = useState(true);

  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.userAgent)), []);

  // Load the names once the page has settled, and check them on every open.
  useEffect(() => {
    const t = setTimeout(() => void refreshNames(setNames), 1500);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (paletteOpen) void refreshNames(setNames).then(setNames);
  }, [paletteOpen]);

  useEffect(() => {
    if (!paletteOpen) return;
    setQuery(initialQuery);
    setHits([]);
    setAct(null);
    setError(null);
    setPicked(null);
    setRecents(readRecents());
    inputRef.current?.focus();
  }, [paletteOpen, initialQuery]);

  // Search as you type, a beat after the last key.
  useEffect(() => {
    if (!paletteOpen) return;
    const q = query.trim();
    if (!q) {
      setHits([]);
      setAct(null);
      setHitsFor('');
      return;
    }
    let stale = false;
    const t = setTimeout(async () => {
      const [res, preview] = await Promise.all([
        paletteSearch(q).catch(() => []),
        looksLikeAct(q) ? previewActAction(q).catch(() => null) : Promise.resolve(null),
      ]);
      if (stale) return;
      setHits(res);
      setAct(preview);
      setHitsFor(q);
    }, 90);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [query, paletteOpen]);

  const go = (href: string, recent?: Recent) => {
    if (recent) pushRecent(recent);
    ctx.closePalette();
    ctx.navigate(href);
  };

  const claudeHere = useClaudeHere(act?.kind === 'none' ? act.claude : null);
  const rows = useMemo<Row[]>(() => {
    const q = query.trim();
    const runCommand = (c: Command) => () => {
      ctx.closePalette();
      if (c.href) ctx.navigate(c.href);
      else return c.run?.(ctx);
    };
    const visible = commands.filter((c) => !c.hidden);

    if (!q) {
      const recentRows: Row[] = recents.map((r) => ({
        key: `recent:${r.href}`,
        group: 'Recent',
        title: r.title,
        subtitle: r.subtitle,
        perform: () => go(r.href, r),
      }));
      const cmdRows = visible
        .map((c) => ({ c, g: c.group ?? 'Commands' }))
        .sort((a, b) => groupRank(a.g) - groupRank(b.g) || (a.c.order ?? 50) - (b.c.order ?? 50))
        .map(({ c, g }) => ({
          key: c.id,
          group: g,
          title: c.title,
          shortcut: c.shortcut,
          perform: runCommand(c),
        }));
      return [...recentRows, ...cmdRows];
    }

    const actRows: Row[] = [];
    if (act?.kind === 'command') {
      const token = act.token;
      actRows.push({
        key: `act:${token}`,
        group: 'Do',
        title: act.title,
        subtitle: act.count
          ? 'Press Enter to do it. You can undo it after.'
          : 'Nobody matches that yet.',
        perform: async () => {
          if (!act.count) {
            setError('Nobody matches that. Check the circle, tag or company name.');
            return;
          }
          ctx.closePalette();
          const r = await runActAction(token);
          ctx.toast(r);
        },
      });
    } else if (act?.kind === 'none' && looksLikeAct(q)) {
      if (claudeHere) {
        actRows.push({
          key: 'act:claude',
          group: 'Do',
          title: `Ask Claude to do “${q}”`,
          subtitle: 'Opens your Claude. It shows what would change before it changes anything.',
          perform: async () => {
            ctx.closePalette();
            ctx.toast({
              message: await openInClaude(promptText('change_many', { change: q })),
              undo: null,
            });
          },
        });
      }
      for (const ex of ACT_EXAMPLES.slice(0, 3)) {
        actRows.push({
          key: `act:example:${ex}`,
          group: 'Do',
          title: `Try: ${ex}`,
          subtitle: 'Use your own circle, tag, company or city names.',
          perform: () => setQuery(ex),
        });
      }
    }
    if (/\?$|^(who|which|anyone|anybody|what)\b/i.test(q) && q.split(/\s+/).length >= 3) {
      actRows.push({
        key: 'meaning',
        group: 'Do',
        title: `Search notes by meaning: “${q}”`,
        perform: () => go(`/people/meaning?q=${encodeURIComponent(q)}`),
      });
    }

    // Names on this device first, then what only the server knows. A name a
    // typo away waits below people the server found as typed ("Boston" is a
    // city before it's a slip for Bolton).
    const local = names ? searchNames(names, q) : [];
    const hitRow = (h: Pick<PaletteHit, 'kind' | 'id' | 'title' | 'subtitle' | 'href'>): Row => ({
      key: `${h.kind}:${h.id}`,
      group: HIT_GROUP[h.kind],
      title: h.title,
      subtitle: h.subtitle,
      perform: () =>
        go(
          h.href,
          h.kind === 'person' || h.kind === 'company'
            ? { href: h.href, title: h.title }
            : undefined,
        ),
    });
    const sure = local.filter((h) => h.match !== 'typo');
    const seen = new Set<string>();
    const hitRows = [
      ...sure.map((h) => ({ ...hitRow(h), ready: true })),
      ...hits.filter((h) => !h.typo).map(hitRow),
      ...local.filter((h) => h.match === 'typo').map(hitRow),
      ...hits.filter((h) => h.typo).map(hitRow),
    ]
      .filter((r) => !seen.has(r.key) && seen.add(r.key))
      .sort((a, b) => groupRank(a.group) - groupRank(b.group));
    const cmdRows = visible
      .map((c) => ({ c, score: bestScore(q, c.title, c.keywords) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map(({ c }) => ({
        key: c.id,
        group: c.group ?? 'Commands',
        title: c.title,
        shortcut: c.shortcut,
        perform: runCommand(c),
      }));

    // Strong command matches ("trash", "new person") go above search results.
    const topCmd = cmdRows.length && bestScore(q, cmdRows[0]!.title) >= 600;
    const extra: Row[] = [];
    const looksLikeName = /\p{L}/u.test(q) && q.length <= 60;
    const exactPerson = [...local, ...hits].some(
      (h) => h.kind === 'person' && h.title.toLowerCase() === q.toLowerCase(),
    );
    if (looksLikeName && !exactPerson && act?.kind !== 'command') {
      extra.push({
        key: 'quick-add',
        group: 'Create',
        title: `Add “${q}” as a new person`,
        perform: async () => {
          const res = await quickAddPerson(q);
          if (res.error || !res.id) {
            setError(res.error ?? 'Couldn’t add them.');
            return;
          }
          go(`/people/${res.id}`, { href: `/people/${res.id}`, title: q });
          ctx.toast({ message: `Added ${q}.` });
        },
      });
    }
    extra.push({
      key: 'search-all',
      group: 'Lists',
      title: `See everything for “${q}”`,
      perform: () => go(`/search?q=${encodeURIComponent(q)}`),
    });
    extra.push({
      key: 'search-people',
      group: 'Lists',
      title: `Search people for “${q}”`,
      perform: () => go(`/people?q=${encodeURIComponent(q)}`),
    });

    // A command the words read as goes first: that's what was typed.
    const doFirst = actRows.filter((r) => r.key !== 'meaning');
    const meaning = actRows.filter((r) => r.key === 'meaning');
    return topCmd
      ? [
          ...doFirst,
          ...cmdRows.map((r) => ({ ...r, ready: true })),
          ...hitRows,
          ...meaning,
          ...extra,
        ]
      : [...doFirst, ...hitRows, ...cmdRows, ...meaning, ...extra];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, hits, act, commands, recents, ctx, names, claudeHere]);

  const active = Math.max(
    0,
    rows.findIndex((r) => r.key === picked),
  );
  const setActive = (i: number) => setPicked(rows[i]?.key ?? null);
  const searching = query.trim() !== '' && !fresh;
  // A person found on this device, or a command that matches well, stays first
  // whatever the server adds. Something like "snooze all Network" doesn't.
  const firstIsFinal = rows[0]?.ready === true && !looksLikeAct(query.trim());
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const perform = (row: Row | undefined) => {
    if (!row) return;
    setError(null);
    start(async () => {
      await row.perform();
    });
  };

  // Enter pressed while results were on their way: act once they're in.
  useEffect(() => {
    if (!enterQueued || searching) return;
    setEnterQueued(false);
    perform(rows[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enterQueued, searching]);

  if (!paletteOpen) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    const down = e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n');
    const up = e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p');
    if (down || up) {
      e.preventDefault();
      if (rows.length) setActive((active + (down ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (searching && active === 0 && !firstIsFinal) setEnterQueued(true);
      else perform(rows[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      ctx.closePalette();
    }
  };

  let lastGroup = '';
  return (
    <div
      className="fixed inset-0 z-50 flex animate-fade-in items-start justify-center bg-neutral-950/30 p-0 backdrop-blur-sm sm:p-4 sm:pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) ctx.closePalette();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search and commands"
        className="flex max-h-[100dvh] w-full animate-pop-in flex-col overflow-hidden bg-white shadow-pop ring-1 ring-neutral-200/80 sm:max-h-[70vh] sm:max-w-xl sm:rounded-2xl dark:bg-neutral-900 dark:ring-neutral-800"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <div className="flex items-center gap-2 border-b border-neutral-200 px-4 dark:border-neutral-800">
          <span aria-hidden className="text-neutral-500 dark:text-neutral-400">
            ⌕
          </span>
          <input
            ref={inputRef}
            data-palette-input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked(null);
              setEnterQueued(false);
            }}
            onKeyDown={onKeyDown}
            placeholder="Find someone, or type a command like “snooze Network till January”…"
            aria-label="Search people, notes, calls, emails and commands"
            aria-controls="palette-list"
            aria-activedescendant={rows[active] ? `palette-row-${active}` : undefined}
            role="combobox"
            aria-expanded="true"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            className="h-14 flex-1 bg-transparent text-base outline-none placeholder:text-neutral-400"
          />
          <button
            type="button"
            onClick={() => ctx.closePalette()}
            className="rounded px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <span className="sm:hidden">Cancel</span>
            <kbd className="hidden font-sans text-xs sm:inline">Esc</kbd>
          </button>
        </div>
        {error ? <p className="px-4 pt-2 text-sm text-red-600 dark:text-red-400">{error}</p> : null}
        <div ref={listRef} id="palette-list" role="listbox" className="flex-1 overflow-y-auto py-2">
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-neutral-500">
              {pending ? 'Working…' : 'Nothing found.'}
            </p>
          ) : (
            rows.map((row, i) => {
              const header = row.group !== lastGroup ? row.group : null;
              lastGroup = row.group;
              return (
                <div key={row.key}>
                  {header ? (
                    <div className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-neutral-500 first:pt-1">
                      {header}
                    </div>
                  ) : null}
                  <div
                    id={`palette-row-${i}`}
                    role="option"
                    aria-selected={i === active}
                    data-index={i}
                    onMouseMove={() => setActive(i)}
                    onClick={() => perform(row)}
                    className={`mx-2 flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${
                      i === active
                        ? 'bg-accent-50 text-accent-900 dark:bg-accent-950/60 dark:text-accent-100'
                        : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{row.title}</div>
                      {row.subtitle ? (
                        <div className="truncate text-xs text-neutral-500">{row.subtitle}</div>
                      ) : null}
                    </div>
                    {row.shortcut ? <Keys shortcut={row.shortcut} mac={mac} /> : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
        <div className="hidden gap-4 border-t border-neutral-200 px-4 py-2 text-xs text-neutral-500 sm:flex dark:border-neutral-800">
          <span>↑↓ to move</span>
          <span>↵ to open</span>
          <span>? for all shortcuts</span>
        </div>
      </div>
    </div>
  );
}

export function Keys({ shortcut, mac }: { shortcut: string; mac: boolean }) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-neutral-500">
      {shortcutLabel(shortcut, mac).map((step, i) => (
        <span key={i} className="flex gap-0.5">
          {i > 0 ? (
            <span className="px-0.5 text-neutral-500 dark:text-neutral-400">then</span>
          ) : null}
          {step.map((k) => (
            <kbd
              key={k}
              className="min-w-[1.4rem] rounded border border-neutral-300 bg-neutral-50 px-1 py-0.5 text-center font-sans dark:border-neutral-700 dark:bg-neutral-800"
            >
              {k}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  );
}
