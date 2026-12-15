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

export function installErrorHook(): void {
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
      g.__crmErrors!.push({ at: new Date().toISOString(), message });
      if (g.__crmErrors!.length > MAX) g.__crmErrors!.splice(0, g.__crmErrors!.length - MAX);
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
