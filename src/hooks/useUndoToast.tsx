import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CheckCircle2, RotateCcw, X } from 'lucide-react';

export interface UndoToastOptions {
  message: string;
  undoLabel?: string;
  /** Duration in milliseconds before auto-dismissing. Defaults to 5000ms (5s). */
  durationMs?: number;
  onUndo?: () => void | Promise<void>;
}

interface ActiveToast extends UndoToastOptions {
  id: string;
  durationMs: number;
  createdAtMs: number;
  undoing?: boolean;
}

interface UndoToastContextValue {
  showUndoToast: (opts: UndoToastOptions) => string;
  dismissToast: (id: string) => void;
}

const UndoToastContext = createContext<UndoToastContextValue | null>(null);

export const DEFAULT_UNDO_DURATION_MS = 5000;

/**
 * Global provider rendering bottom-right 5-second Undo toasts so any view
 * (KDS, Menu, Recipes, POS, Bulk Import) can offer instant one-click recovery.
 */
export function UndoToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ActiveToast[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing) {
      clearTimeout(existing);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showUndoToast = useCallback(
    (opts: UndoToastOptions): string => {
      const id = `ut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const durationMs = Math.max(1500, opts.durationMs ?? DEFAULT_UNDO_DURATION_MS);
      const entry: ActiveToast = {
        ...opts,
        id,
        durationMs,
        createdAtMs: Date.now(),
      };
      setToasts((prev) => [...prev.slice(-3), entry]);
      const timer = setTimeout(() => {
        dismissToast(id);
      }, durationMs);
      timersRef.current.set(id, timer);
      return id;
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const handleUndo = async (toast: ActiveToast) => {
    if (!toast.onUndo || toast.undoing) return;
    const existing = timersRef.current.get(toast.id);
    if (existing) {
      clearTimeout(existing);
      timersRef.current.delete(toast.id);
    }
    setToasts((prev) => prev.map((t) => (t.id === toast.id ? { ...t, undoing: true } : t)));
    try {
      await toast.onUndo();
    } finally {
      dismissToast(toast.id);
    }
  };

  return (
    <UndoToastContext.Provider value={{ showUndoToast, dismissToast }}>
      {children}
      <UndoToastStack toasts={toasts} onUndo={handleUndo} onDismiss={dismissToast} />
    </UndoToastContext.Provider>
  );
}

export function UndoToastStack({
  toasts,
  onUndo,
  onDismiss,
}: {
  toasts: ActiveToast[];
  onUndo: (toast: ActiveToast) => void | Promise<void>;
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-[80] flex flex-col gap-2 w-[min(380px,calc(100vw-2rem))] pointer-events-none"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto bg-slate-900 text-white border border-slate-700 rounded-xl shadow-xl overflow-hidden"
        >
          <div className="px-4 py-3 flex items-center gap-3 text-xs">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="flex-1 leading-snug">{toast.message}</span>
            {toast.onUndo && (
              <button
                type="button"
                disabled={toast.undoing}
                onClick={() => void onUndo(toast)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-teal-200 hover:text-white bg-teal-800/80 hover:bg-teal-700 rounded-lg cursor-pointer shrink-0 disabled:opacity-60"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{toast.undoing ? 'Restoring...' : toast.undoLabel ?? 'Undo'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="p-0.5 text-slate-400 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <UndoProgressBar durationMs={toast.durationMs} />
        </div>
      ))}
    </div>
  );
}

function UndoProgressBar({ durationMs }: { durationMs: number }) {
  const [shrunk, setShrunk] = useState(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setShrunk(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="h-0.5 w-full bg-slate-800 overflow-hidden">
      <div
        className="h-full bg-teal-400 origin-left transition-transform ease-linear"
        style={{
          transitionDuration: `${durationMs}ms`,
          transform: shrunk ? 'scaleX(0)' : 'scaleX(1)',
        }}
      />
    </div>
  );
}

/**
 * Shared hook to trigger 5-second Undo toasts from any protected view.
 */
export function useUndoToast(): UndoToastContextValue {
  const ctx = useContext(UndoToastContext);
  if (!ctx) {
    throw new Error('useUndoToast must be used inside UndoToastProvider');
  }
  return ctx;
}
