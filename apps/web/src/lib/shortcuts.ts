/**
 * Keyboard shortcut strings, shared by the key handler and the help screen.
 *
 * A shortcut is one or more steps separated by spaces; each step is a key with
 * optional modifiers joined by "+": `mod+k`, `g p`, `?`, `shift+enter`.
 * `mod` is ⌘ on a Mac and Ctrl elsewhere.
 */

export interface KeyStep {
  key: string;
  mod: boolean;
  shift: boolean;
  alt: boolean;
}

export function parseShortcut(s: string): KeyStep[] {
  return s
    .trim()
    .split(/\s+/)
    .map((step) => {
      const parts = step.toLowerCase().split('+');
      // "shift++" would be odd; a lone "+" key is written "plus".
      const key = parts.pop() ?? '';
      return {
        key: key === 'plus' ? '+' : key === 'space' ? ' ' : key,
        mod: parts.includes('mod') || parts.includes('cmd') || parts.includes('ctrl'),
        shift: parts.includes('shift'),
        alt: parts.includes('alt') || parts.includes('option'),
      };
    });
}

/** What a keydown event looks like as a step. Printable keys keep their character. */
export function eventStep(e: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): KeyStep {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  return {
    key,
    mod: e.metaKey || e.ctrlKey,
    // For printable symbols like "?" the shift is part of the character.
    shift: e.key.length === 1 && !/[a-z]/i.test(e.key) ? false : e.shiftKey,
    alt: e.altKey,
  };
}

export const stepsEqual = (a: KeyStep, b: KeyStep) =>
  a.key === b.key && a.mod === b.mod && a.shift === b.shift && a.alt === b.alt;

export type MatchResult = 'none' | 'partial' | 'full';

/** Does the sequence typed so far match the shortcut fully, as a prefix, or not at all? */
export function matchSequence(typed: KeyStep[], shortcut: KeyStep[]): MatchResult {
  if (typed.length > shortcut.length) return 'none';
  for (let i = 0; i < typed.length; i++) if (!stepsEqual(typed[i]!, shortcut[i]!)) return 'none';
  return typed.length === shortcut.length ? 'full' : 'partial';
}

/** For display: `mod+k` → ["⌘", "K"] on a Mac, ["Ctrl", "K"] elsewhere. */
export function shortcutLabel(s: string, mac: boolean): string[][] {
  return parseShortcut(s).map((step) => {
    const out: string[] = [];
    if (step.mod) out.push(mac ? '⌘' : 'Ctrl');
    if (step.alt) out.push(mac ? '⌥' : 'Alt');
    if (step.shift) out.push(mac ? '⇧' : 'Shift');
    const names: Record<string, string> = {
      enter: '↵',
      escape: 'Esc',
      arrowup: '↑',
      arrowdown: '↓',
      ' ': 'Space',
      backspace: '⌫',
    };
    out.push(names[step.key] ?? step.key.toUpperCase());
    return out;
  });
}
