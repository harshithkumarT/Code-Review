import { createContext, useContext, useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { CheckCircle2, AlertCircle, Loader2, Sparkles, X, Info } from 'lucide-react';

const ToastContext = createContext(null);

const MAX_TOASTS = 5;

/**
 * Toast API:
 *   toast.success(message, duration?, options?)
 *   toast.error / toast.info / toast.loading / toast.reviewComplete (same signature)
 *   toast.dismiss(id)
 * options.action = { label, onClick } renders an inline action button.
 */
export const ToastProvider = ({ children }) => {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const removeToast = useCallback((id) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback(
    (type, message, duration = 4000, options = {}) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setToasts((prev) => [...prev, { id, type, message, action: options.action }].slice(-MAX_TOASTS));
      if (duration > 0) {
        timers.current.set(
          id,
          setTimeout(() => removeToast(id), duration)
        );
      }
      return id;
    },
    [removeToast]
  );

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => clearTimeout(timer));
  }, []);

  const toast = useMemo(
    () => ({
      success: (msg, duration, options) => addToast('success', msg, duration, options),
      error: (msg, duration = 6000, options) => addToast('error', msg, duration, options),
      info: (msg, duration, options) => addToast('info', msg, duration, options),
      loading: (msg, duration = 0, options) => addToast('loading', msg, duration, options),
      reviewComplete: (msg, duration = 8000, options) => addToast('reviewComplete', msg, duration, options),
      dismiss: (id) => removeToast(id),
    }),
    [addToast, removeToast]
  );

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div
        className="fixed bottom-5 right-5 z-50 flex flex-col space-y-3 max-w-sm w-full pointer-events-none px-4 sm:px-0"
        role="region"
        aria-live="polite"
        aria-label="Notifications"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.type === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-center justify-between p-4 rounded-2xl border shadow-2xl backdrop-blur-md transition-all duration-300 transform translate-y-0 animate-slideUp ${
              t.type === 'success'
                ? 'bg-slate-900/95 border-emerald-500/40 text-emerald-300'
                : t.type === 'error'
                ? 'bg-slate-900/95 border-rose-500/40 text-rose-300'
                : t.type === 'loading' || t.type === 'info'
                ? 'bg-slate-900/95 border-indigo-500/40 text-indigo-300'
                : 'bg-gradient-to-r from-indigo-950/95 to-slate-900/95 border-cyan-500/50 text-cyan-200'
            }`}
          >
            <div className="flex items-center space-x-3 min-w-0">
              <div className="shrink-0">
                {t.type === 'success' && <CheckCircle2 className="w-5 h-5 text-emerald-400" />}
                {t.type === 'error' && <AlertCircle className="w-5 h-5 text-rose-400" />}
                {t.type === 'info' && <Info className="w-5 h-5 text-indigo-400" />}
                {t.type === 'loading' && <Loader2 className="w-5 h-5 text-indigo-400 animate-spin" />}
                {t.type === 'reviewComplete' && <Sparkles className="w-5 h-5 text-cyan-400" />}
              </div>
              <div className="min-w-0 space-y-1.5">
                <p className="text-xs font-semibold leading-snug break-words">{t.message}</p>
                {t.action && (
                  <button
                    type="button"
                    onClick={() => {
                      t.action.onClick();
                      removeToast(t.id);
                    }}
                    className="text-[11px] font-bold underline underline-offset-2 hover:text-white cursor-pointer"
                  >
                    {t.action.label}
                  </button>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => removeToast(t.id)}
              aria-label="Dismiss notification"
              className="p-1 text-slate-400 hover:text-white rounded-lg transition-colors ml-2 shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = () => {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within a ToastProvider');
  return ctx;
};
