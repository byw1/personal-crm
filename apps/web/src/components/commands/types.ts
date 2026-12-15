import type { UndoResult } from '@/lib/undo';

/**
 * A command: something you can do from the ⌘K palette and, if it has one,
 * from a keyboard shortcut. Register commands with `useRegisterCommands`
 * (client components), `<PageCommands>` (server components) or by adding to
 * GLOBAL_COMMANDS in global-commands.ts.
 */
export interface Command {
  /** Unique; a later registration with the same id replaces an earlier one. */
  id: string;
  title: string;
  /** Palette heading, e.g. "Go to", "Create", "This person". */
  group?: string;
  /** Extra words the palette matches on. */
  keywords?: string[];
  /** e.g. `g p`, `mod+k`, `e`. See lib/shortcuts.ts. */
  shortcut?: string;
  /** Navigate here. */
  href?: string;
  /** Or run this. */
  run?: (ctx: CommandContext) => void | Promise<void>;
  /** Leave out of the palette (the shortcut still works and shows in help). */
  hidden?: boolean;
  /** Fire the shortcut even while typing in a field. Use only with `mod+`. */
  whileTyping?: boolean;
  /** Lower sorts first within a group. */
  order?: number;
}

export interface CommandContext {
  navigate: (href: string) => void;
  toast: (r: UndoResult | { message: string; undo?: null }) => void;
  openPalette: (query?: string) => void;
  closePalette: () => void;
}

/**
 * The serializable form a server component can pass to `<PageCommands>`:
 * a link, a bound server action, or an element on the page to focus or click.
 */
export interface PageCommand {
  id: string;
  title: string;
  group?: string;
  keywords?: string[];
  shortcut?: string;
  href?: string;
  /** A server action; if it returns an UndoResult, a toast with Undo shows. */
  action?: () => Promise<UndoResult | void>;
  /** After the action, go here. */
  then?: string;
  /** CSS selector of a field to focus, or a button/details to click open. */
  focus?: string;
}
