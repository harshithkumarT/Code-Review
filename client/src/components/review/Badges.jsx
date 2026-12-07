import { Clock, Loader2, CheckCircle2, XCircle } from 'lucide-react';

const STATUS_STYLES = {
  queued: {
    label: 'Queued',
    icon: Clock,
    className: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/30',
  },
  processing: {
    label: 'Analyzing',
    icon: Loader2,
    spin: true,
    className: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border-indigo-500/30',
  },
  completed: {
    label: 'Completed',
    icon: CheckCircle2,
    className: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  },
  failed: {
    label: 'Failed',
    icon: XCircle,
    className: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
  },
};

export function StatusBadge({ status }) {
  const style = STATUS_STYLES[status] || STATUS_STYLES.queued;
  const Icon = style.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-1 border text-[11px] font-semibold rounded-full ${style.className}`}
    >
      <Icon className={`w-3.5 h-3.5 ${style.spin ? 'animate-spin' : ''}`} />
      {style.label}
    </span>
  );
}

const SEVERITY_STYLES = {
  critical: 'bg-rose-600/15 text-rose-600 dark:text-rose-300 border-rose-500/40',
  high: 'bg-orange-500/15 text-orange-600 dark:text-orange-300 border-orange-500/40',
  medium: 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/40',
  low: 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/40',
};

/** Severity (bugs/security) or impact (optimizations): low | medium | high | critical. */
export function SeverityBadge({ level, prefix }) {
  const key = String(level || 'low').toLowerCase();
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 border text-[10px] font-bold uppercase tracking-wide rounded-md ${
        SEVERITY_STYLES[key] || SEVERITY_STYLES.low
      }`}
    >
      {prefix ? `${prefix} ` : ''}
      {key}
    </span>
  );
}

export function ScorePill({ score }) {
  if (score === null || score === undefined) return null;
  const color =
    score >= 85
      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
      : score >= 70
      ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
      : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20';
  return <span className={`px-3 py-1 border text-xs font-bold rounded-full ${color}`}>Score: {score}/100</span>;
}
