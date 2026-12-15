'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useTransition,
} from 'react';
import { useRouter } from 'next/navigation';
import type { UndoResult } from '@/lib/undo';
import { undoAction } from '@/server/shell-actions';

/**
 * Toasts with Undo. Deletes happen at once (no "Are you sure?"), and this is
 * how you take one back: press Undo, or ⌘Z / Ctrl+Z anywhere outside a text
 * field, within ten minutes.
 */

interface Toast {
  id: number;
  message: string;
  undo: string | null;
}

interface ToastApi {
  show: (r: UndoResult | { message: string; undo?: string | null }) => void;
  /** Undo the most recent undoable toast. Returns false if there was none. */
  undoLast: () => boolean;
}

const Ctx = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(Ctx);
  if (!api) throw new Error('useToast needs <ToastProvider>');
  return api;
}

const VISIBLE_MS = 8000;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const lastUndo = useRef<string | null>(null);
  const nextId = useRef(1);
  const router = useRouter();

  const dismiss = useCallback((id: number) => {
    setToasts((ts) => ts.filter((t) => t.id !== id));
  }, []);

  const show = useCallback<ToastApi['show']>((r) => {
    const t = { id: nextId.current++, message: r.message, undo: r.undo ?? null };
    if (t.undo) lastUndo.current = t.undo;
    setToasts((ts) => [...ts.slice(-2), t]);
  }, []);

  const doUndo = useCallback(
    async (token: string, toastId?: number) => {
      if (lastUndo.current === token) lastUndo.current = null;
      if (toastId != null) dismiss(toastId);
      const ok = await undoAction(token);
      router.refresh();
      show({ message: ok ? 'Undone.' : 'Too late to undo that one.' });
    },
    [dismiss, router, show],
  );

  const undoLast = useCallback(() => {
    const token = lastUndo.current;
    if (!token) return false;
    const t = toasts.find((x) => x.undo === token);
    void doUndo(token, t?.id);
    return true;
  }, [doUndo, toasts]);

  const api = useRef<ToastApi>({ show, undoLast });
  api.current.show = show;
  api.current.undoLast = undoLast;
  const stable = useRef<ToastApi>({
    show: (r) => api.current.show(r),
    undoLast: () => api.current.undoLast(),
  }).current;

  return (
    <Ctx.Provider value={stable}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 px-4 md:bottom-6"
      >
        {toasts.map((t) => (
          <ToastView key={t.id} toast={t} onDone={() => dismiss(t.id)} onUndo={doUndo} />
        ))}
      </div>
    </Ctx.Provider>
  );
}

function ToastView({
  toast,
  onDone,
  onUndo,
}: {
  toast: Toast;
  onDone: () => void;
  onUndo: (token: string, id: number) => Promise<void>;
}) {
  const [hover, setHover] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (hover) return;
    const t = setTimeout(onDone, VISIBLE_MS);
    return () => clearTimeout(t);
  }, [hover, onDone]);
  return (
    <div
      role="status"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="pointer-events-auto flex w-full max-w-sm animate-rise-in items-center gap-3 rounded-xl bg-neutral-900 px-4 py-3 text-sm text-white shadow-pop dark:bg-neutral-100 dark:text-neutral-900"
    >
      <span className="flex-1">{toast.message}</span>
      {toast.undo ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => start(() => onUndo(toast.undo!, toast.id))}
          className="font-semibold text-accent-300 hover:underline disabled:opacity-60 dark:text-accent-700"
        >
          Undo
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDone}
        className="-mr-1 px-1 text-neutral-400 hover:text-white dark:hover:text-neutral-900"
      >
        ×
      </button>
    </div>
  );
}

/**
 * A button that runs an undoable server action, shows its toast, and
 * optionally moves on to another page. Use it for every delete.
 */
export function UndoButton({
  action,
  then,
  children,
  className,
  label,
}: {
  action: () => Promise<UndoResult | void>;
  then?: string;
  children: React.ReactNode;
  className?: string;
  label?: string;
}) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={pending}
      className={className}
      onClick={() =>
        start(async () => {
          const r = await action();
          if (r) toast.show(r);
          if (then) router.push(then);
        })
      }
    >
      {children}
    </button>
  );
}
