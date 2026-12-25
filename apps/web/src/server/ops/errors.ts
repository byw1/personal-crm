/**
 * The last errors the server logged, kept in memory for the Status page.
 * Installed once from instrumentation.ts; survives hot reloads via globalThis.
 */
export interface LoggedError {
  at: string;
  message: string;
}

const MAX = 50;
const g = globalThis as typeof globalThis & {
  __crmErrors?: LoggedError[];
  __crmErrorHook?: boolean;
};

export function recentErrors(): LoggedError[] {
  return [...(g.__crmErrors ?? [])].reverse();
}

/** Add one to the list, e.g. from the jobs process. */
export function recordError(error: LoggedError): void {
  const list = (g.__crmErrors ??= []);
  list.push(error);
  if (list.length > MAX) list.splice(0, list.length - MAX);
}

/** `forward` also hears about each one, so the jobs process can pass them on. */
export function installErrorHook(forward?: (error: LoggedError) => void): void {
  if (g.__crmErrorHook) return;
  g.__crmErrorHook = true;
  g.__crmErrors = [];
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const message = args
        .map((a) =>
          a instanceof Error ? (a.stack ?? a.message) : typeof a === 'string' ? a : safe(a),
        )
        .join(' ')
        .slice(0, 4000);
      const error = { at: new Date().toISOString(), message };
      recordError(error);
      forward?.(error);
    } catch {
      /* never let logging break logging */
    }
    original(...args);
  };
}

function safe(v: unknown): string {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}
