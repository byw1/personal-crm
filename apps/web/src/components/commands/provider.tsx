'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useRouter } from 'next/navigation';
import { eventStep, matchSequence, parseShortcut, type KeyStep } from '@/lib/shortcuts';
import { useToast } from '../shell/toast';
import { GLOBAL_COMMANDS } from './global-commands';
import { Palette } from './palette';
import { ShortcutHelp } from './help';
import type { Command, CommandContext } from './types';

/**
 * Holds every registered command, opens the ⌘K palette and the shortcut
 * help, and listens for keyboard shortcuts on the whole page.
 */

interface Registry {
  register: (source: string, commands: Command[]) => () => void;
  commands: Command[];
  ctx: CommandContext;
  paletteOpen: boolean;
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  initialQuery: string;
}

const Ctx = createContext<Registry | null>(null);

export function useCommands(): Registry {
  const r = useContext(Ctx);
  if (!r) throw new Error('useCommands needs <CommandsProvider>');
  return r;
}

/** Register commands for as long as the calling component is mounted. */
export function useRegisterCommands(source: string, commands: Command[]) {
  const { register } = useCommands();
  const key = JSON.stringify(commands.map((c) => [c.id, c.title, c.shortcut, c.href]));
  const latest = useRef(commands);
  latest.current = commands;
  useEffect(
    () => register(source, latest.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [register, source, key],
  );
}

const isTypingIn = (el: EventTarget | null) => {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color'].includes(type);
  }
  return false;
};

/** Move focus through the page's list rows (`data-nav-item`). */
function moveInList(delta: number) {
  const items = [...document.querySelectorAll<HTMLElement>('[data-nav-item]')].filter(
    (el) => el.offsetParent !== null,
  );
  if (items.length === 0) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next =
    at < 0
      ? delta > 0
        ? 0
        : items.length - 1
      : Math.max(0, Math.min(items.length - 1, at + delta));
  items[next]!.focus();
  items[next]!.scrollIntoView({ block: 'nearest' });
}

export function CommandsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const toast = useToast();
  const [sources, setSources] = useState<Map<string, Command[]>>(() => new Map());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [initialQuery, setInitialQuery] = useState('');

  const register = useCallback((source: string, commands: Command[]) => {
    setSources((prev) => new Map(prev).set(source, commands));
    return () =>
      setSources((prev) => {
        const next = new Map(prev);
        next.delete(source);
        return next;
      });
  }, []);

  const openPalette = useCallback((query = '') => {
    // flushSync so the input exists and can take focus inside the tap that
    // opened it; iOS only raises the keyboard for focus during a user gesture.
    flushSync(() => {
      setInitialQuery(query);
      setHelpOpen(false);
      setPaletteOpen(true);
    });
    document.querySelector<HTMLInputElement>('[data-palette-input]')?.focus();
  }, []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);

  const ctx = useMemo<CommandContext>(
    () => ({
      navigate: (href) => router.push(href),
      toast: (r) => toast.show(r),
      openPalette,
      closePalette,
    }),
    [router, toast, openPalette, closePalette],
  );

  const builtIns = useMemo<Command[]>(
    () => [
      {
        id: 'palette',
        title: 'Search and commands',
        shortcut: 'mod+k',
        hidden: true,
        whileTyping: true,
        group: 'General',
        run: () => (paletteOpen ? closePalette() : openPalette()),
      },
      {
        id: 'search',
        title: 'Search',
        shortcut: '/',
        hidden: true,
        group: 'General',
        run: () => {
          const field = document.querySelector<HTMLInputElement>('[data-page-search]');
          if (field && field.offsetParent !== null) {
            field.focus();
            field.select();
          } else openPalette();
        },
      },
      {
        id: 'help',
        title: 'Keyboard shortcuts',
        shortcut: '?',
        group: 'General',
        keywords: ['help', 'keys', 'hotkeys'],
        run: () => {
          setPaletteOpen(false);
          setHelpOpen(true);
        },
      },
      {
        id: 'undo',
        title: 'Undo last delete',
        shortcut: 'mod+z',
        group: 'General',
        keywords: ['restore', 'oops'],
        run: () => {
          if (!toast.undoLast()) toast.show({ message: 'Nothing to undo.' });
        },
      },
      {
        id: 'list:next',
        title: 'Next item in the list',
        shortcut: 'j',
        hidden: true,
        group: 'Lists',
        run: () => moveInList(1),
      },
      {
        id: 'list:prev',
        title: 'Previous item in the list',
        shortcut: 'k',
        hidden: true,
        group: 'Lists',
        run: () => moveInList(-1),
      },
    ],
    [paletteOpen, openPalette, closePalette, toast],
  );

  // Later registrations win on id clashes: page commands can override globals.
  const commands = useMemo(() => {
    const byId = new Map<string, Command>();
    for (const c of [...builtIns, ...GLOBAL_COMMANDS, ...[...sources.values()].flat()]) {
      byId.set(c.id, c);
    }
    return [...byId.values()];
  }, [builtIns, sources]);

  // ─── Shortcut listener ───
  const typed = useRef<KeyStep[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef({ commands, ctx, paletteOpen, helpOpen });
  live.current = { commands, ctx, paletteOpen, helpOpen };

  useEffect(() => {
    const parsed = () =>
      live.current.commands
        .filter((c) => c.shortcut)
        .map((c) => ({ c, steps: parseShortcut(c.shortcut!) }));

    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return;
      if (['Shift', 'Meta', 'Control', 'Alt', 'CapsLock'].includes(e.key)) return;
      const { paletteOpen, helpOpen } = live.current;
      const step = eventStep(e);
      const typing = isTypingIn(e.target);

      if (helpOpen) {
        if (step.key === 'escape' || step.key === '?') {
          e.preventDefault();
          setHelpOpen(false);
        }
        return;
      }
      if (typing && step.key === 'escape' && !paletteOpen) {
        (e.target as HTMLElement).blur();
        return;
      }

      const seq = [...typed.current, step];
      const all = parsed().filter(({ c }) => !typing || c.whileTyping);
      // While the palette is open only "whileTyping" shortcuts (⌘K) apply.
      const usable = paletteOpen ? all.filter(({ c }) => c.whileTyping) : all;

      const tryRun = (s: KeyStep[]) => {
        const full = usable.find(({ steps }) => matchSequence(s, steps) === 'full');
        const partial = usable.some(({ steps }) => matchSequence(s, steps) === 'partial');
        return { full, partial };
      };

      let { full, partial } = tryRun(seq);
      let used = seq;
      if (!full && !partial && typed.current.length) {
        // Not part of a sequence after all: try the key on its own.
        ({ full, partial } = tryRun([step]));
        used = [step];
      }
      if (timer.current) clearTimeout(timer.current);
      if (full && !partial) {
        typed.current = [];
        e.preventDefault();
        const { c } = full;
        if (c.href) live.current.ctx.navigate(c.href);
        else void c.run?.(live.current.ctx);
      } else if (partial) {
        typed.current = used;
        if (full) {
          // e.g. "g" alone is a command and "g p" too: wait a beat for the second key.
          timer.current = setTimeout(() => {
            typed.current = [];
            if (full!.c.href) live.current.ctx.navigate(full!.c.href);
            else void full!.c.run?.(live.current.ctx);
          }, 600);
        } else {
          timer.current = setTimeout(() => (typed.current = []), 1200);
        }
        e.preventDefault();
      } else {
        typed.current = [];
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const value = useMemo<Registry>(
    () => ({ register, commands, ctx, paletteOpen, helpOpen, setHelpOpen, initialQuery }),
    [register, commands, ctx, paletteOpen, helpOpen, initialQuery],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <Palette />
      <ShortcutHelp />
    </Ctx.Provider>
  );
}

/** A button that opens the palette, for the header and the phone tab bar. */
export function OpenPaletteButton({
  className,
  children,
  label = 'Search',
  tour,
}: {
  className?: string;
  children: React.ReactNode;
  label?: string;
  /** Marks it for the onboarding tour (`data-tour`). */
  tour?: string;
}) {
  const { ctx } = useCommands();
  return (
    <button
      type="button"
      aria-label={label}
      data-tour={tour}
      className={className}
      onClick={() => ctx.openPalette()}
    >
      {children}
    </button>
  );
}
