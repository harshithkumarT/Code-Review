/** Shared Tailwind class strings so new screens match the existing light/dark look. */
export const ui = {
  card: 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm dark:shadow-xl transition-colors duration-300',
  inset: 'bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl',
  h1: 'text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2',
  h2: 'text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2',
  muted: 'text-xs text-slate-500 dark:text-slate-400',
  label: 'block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5',
  input:
    'w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 transition-all disabled:opacity-60',
  inputSm:
    'w-full px-3 py-2 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 transition-all disabled:opacity-60',
  fieldError: 'text-[11px] text-rose-500 dark:text-rose-400 mt-1',
  primaryButton:
    'px-4 py-2.5 bg-gradient-to-r from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-white font-medium text-xs rounded-xl shadow-lg shadow-indigo-600/20 flex items-center justify-center gap-2 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed',
  secondaryButton:
    'px-3.5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-medium text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed',
  dangerButton:
    'px-3.5 py-2 bg-rose-600/10 hover:bg-rose-600/20 text-rose-600 dark:text-rose-300 border border-rose-500/30 font-medium text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed',
  errorBox: 'p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-600 dark:text-rose-400 text-xs flex items-center gap-2',
  successBox:
    'p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-600 dark:text-emerald-400 text-xs flex items-center gap-2',
};
