/**
 * Google sign-ins that have been started and not finished, keyed by the
 * random `state` that comes back with the owner. In memory: the app is one
 * process, and a sign-in takes a minute. Each works once, for ten minutes.
 */
interface Pending {
  verifier: string;
  redirectUri: string;
  expires: number;
}
const g = globalThis as unknown as { __crmGooglePending?: Map<string, Pending> };
const store = (g.__crmGooglePending ??= new Map());

export function rememberSignIn(state: string, p: Omit<Pending, 'expires'>): void {
  const now = Date.now();
  for (const [k, v] of store) if (v.expires < now) store.delete(k);
  store.set(state, { ...p, expires: now + 10 * 60_000 });
}

export function takeSignIn(state: string): Pending | null {
  const p = store.get(state);
  store.delete(state);
  return p && p.expires > Date.now() ? p : null;
}
