/**
 * The offline outbox. One-tap actions on the daily loop (log a touch,
 * snooze, tick off or add a reminder) go through `submit`. When the server
 * answers, that's that. When it can't be reached (no signal, off Tailscale,
 * the Mac mini asleep), the tap is saved here, in this browser, and sent
 * again once the server is back. Each tap keeps the id and time it got when
 * made, so a touch logged on the train is dated when it happened, and a
 * replay of something that did land is recognised and not done twice.
 *
 * Pure logic; the shell wires it to the real server actions and storage.
 */

export type OutboxKind =
  | 'logTouch'
  | 'snoozePerson'
  | 'completeReminder'
  | 'snoozeReminder'
  | 'deleteReminder'
  | 'addReminder';

export interface OutboxOp {
  id: string;
  kind: OutboxKind;
  args: unknown[];
  /** ISO time of the tap. */
  at: string;
  /** What to call it in "2 changes waiting": "Logged a call". */
  label: string;
}

export type ActionResult<T = unknown> = { ok: true; value: T } | { ok: false; error: string };

export type SubmitResult<T = unknown> =
  | { ok: true; queued: false; value: T; opId: string }
  | { ok: true; queued: true; opId: string }
  | { ok: false; error: string };

export type Performer = (op: OutboxOp) => Promise<ActionResult>;

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const STORAGE_KEY = 'crm.outbox.v1';
/** A request that hasn't answered by then is queued too (and deduplicated if it lands). */
export const SLOW_MS = 8000;

/** "Failed to fetch" (Chrome), "Load failed" (Safari), "NetworkError…" (Firefox). */
export function isNetworkError(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /failed to fetch|load failed|networkerror|network request failed|fetch failed/i.test(msg);
}

export function newOpId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `op_${Array.from(bytes, (b) => (b % 36).toString(36)).join('')}`;
}

const TIMEOUT = Symbol('timeout');

export class Outbox {
  private ops: OutboxOp[] = [];
  private listeners = new Set<() => void>();
  private flushing: Promise<FlushResult> | null = null;
  /** Answers for queued taps that have since been sent, so Undo can still work. */
  private results = new Map<string, unknown>();

  constructor(
    private perform: Performer,
    private store: Store | null = null,
    private isOnline: () => boolean = () => true,
    private slowMs = SLOW_MS,
  ) {
    this.load();
  }

  private load() {
    try {
      const raw = this.store?.getItem(STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      this.ops = Array.isArray(parsed)
        ? parsed.filter(
            (o): o is OutboxOp =>
              !!o &&
              typeof o.id === 'string' &&
              typeof o.kind === 'string' &&
              Array.isArray(o.args),
          )
        : [];
    } catch {
      this.ops = [];
    }
  }

  /** Pick up changes another tab made. */
  reload() {
    this.load();
    this.emit();
  }

  private save() {
    try {
      this.store?.setItem(STORAGE_KEY, JSON.stringify(this.ops));
    } catch {
      // Storage full or blocked: the queue still lives in memory for this tab.
    }
    this.emit();
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Taps waiting to be sent, oldest first. */
  pending(): readonly OutboxOp[] {
    return this.ops;
  }

  private enqueue(op: OutboxOp) {
    if (!this.ops.some((o) => o.id === op.id)) {
      this.ops = [...this.ops, op];
      this.save();
    }
  }

  /** Take a tap back before it's sent (Undo while offline). True if it was still waiting. */
  remove(opId: string): boolean {
    const before = this.ops.length;
    this.ops = this.ops.filter((o) => o.id !== opId);
    if (this.ops.length === before) return false;
    this.save();
    return true;
  }

  /** The server's answer for a tap that was queued and has since been sent. */
  resultOf<T>(opId: string): T | undefined {
    return this.results.get(opId) as T | undefined;
  }

  /** Send now, or keep for later if the server can't be reached. */
  async submit<T>(kind: OutboxKind, args: unknown[], label: string): Promise<SubmitResult<T>> {
    const op: OutboxOp = { id: newOpId(), kind, args, at: new Date().toISOString(), label };
    if (!this.isOnline()) {
      this.enqueue(op);
      return { ok: true, queued: true, opId: op.id };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = this.perform(op);
    try {
      const res = await Promise.race([
        attempt,
        new Promise<typeof TIMEOUT>((resolve) => {
          timer = setTimeout(() => resolve(TIMEOUT), this.slowMs);
        }),
      ]);
      if (res === TIMEOUT) {
        // Still going: keep a copy. If the first try lands, the replay is a no-op.
        attempt.then(
          (r) => {
            if (r.ok) this.results.set(op.id, r.value);
            this.remove(op.id);
          },
          () => {},
        );
        this.enqueue(op);
        return { ok: true, queued: true, opId: op.id };
      }
      if (!res || typeof res !== 'object')
        return { ok: false, error: 'That didn’t save. Try again.' };
      if (!res.ok) return { ok: false, error: res.error };
      return { ok: true, queued: false, value: res.value as T, opId: op.id };
    } catch (err) {
      if (!isNetworkError(err)) {
        return { ok: false, error: 'That didn’t save. Try again.' };
      }
      this.enqueue(op);
      return { ok: true, queued: true, opId: op.id };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Send everything waiting, oldest first. Stops at the first network
   * failure (still offline). A tap the server refuses (say, a reminder that
   * was deleted on another device) is dropped and reported.
   */
  flush(): Promise<FlushResult> {
    this.flushing ??= this.doFlush().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async doFlush(): Promise<FlushResult> {
    const out: FlushResult = { sent: 0, refused: [], offline: false };
    for (const op of [...this.ops]) {
      if (!this.ops.some((o) => o.id === op.id)) continue; // undone meanwhile
      try {
        const res = await this.perform(op);
        if (!res || typeof res !== 'object') {
          // Signed out (the action redirected): keep it for after sign-in.
          out.offline = true;
          break;
        }
        if (res.ok) {
          this.results.set(op.id, res.value);
          out.sent++;
        } else {
          out.refused.push({ op, error: res.error });
        }
        this.remove(op.id);
      } catch (err) {
        if (isNetworkError(err)) {
          out.offline = true;
          break;
        }
        // A server error: drop it rather than retry forever, and say so.
        out.refused.push({ op, error: 'The server couldn’t save it.' });
        this.remove(op.id);
      }
    }
    return out;
  }
}

export interface FlushResult {
  sent: number;
  refused: { op: OutboxOp; error: string }[];
  offline: boolean;
}
