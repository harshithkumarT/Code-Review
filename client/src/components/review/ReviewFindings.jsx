import { Bug, ShieldAlert, Zap, Lightbulb, CheckCircle2 } from 'lucide-react';
import { SeverityBadge } from './Badges';
import { ui } from '../ui/styles';

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };
const bySeverity = (key) => (a, b) =>
  (SEVERITY_ORDER[String(a[key]).toLowerCase()] ?? 9) - (SEVERITY_ORDER[String(b[key]).toLowerCase()] ?? 9);

function Section({ icon: Icon, iconClass, title, count, children, emptyText }) {
  return (
    <section className={`${ui.card} p-6 space-y-4`}>
      <h2 className={ui.h2}>
        <Icon className={`w-4 h-4 ${iconClass}`} /> {title}
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">({count})</span>
      </h2>
      {count === 0 ? (
        <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4" /> {emptyText}
        </p>
      ) : (
        children
      )}
    </section>
  );
}

const LineTag = ({ line }) =>
  line !== null && line !== undefined && line !== '' ? (
    <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-mono">
      L{line}
    </span>
  ) : null;

/** Structured AI findings: bugs, security issues, optimizations and suggestions. */
export default function ReviewFindings({ review }) {
  const bugs = [...(review.bugs || [])].sort(bySeverity('severity'));
  const security = [...(review.securityIssues || [])].sort(bySeverity('severity'));
  const optimizations = [...(review.optimizations || [])].sort(bySeverity('impact'));
  const suggestions = review.suggestions || [];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
      <Section icon={Bug} iconClass="text-amber-500" title="Bugs" count={bugs.length} emptyText="No bugs detected.">
        <ul className="space-y-3">
          {bugs.map((bug, i) => (
            <li key={`bug-${i}`} className={`${ui.inset} p-3 space-y-1.5`}>
              <div className="flex items-center gap-2 flex-wrap">
                <SeverityBadge level={bug.severity} />
                <LineTag line={bug.line} />
              </div>
              <p className="text-xs font-medium text-slate-800 dark:text-slate-100">{bug.issue}</p>
              {bug.suggestion && (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">Fix: </span>
                  {bug.suggestion}
                </p>
              )}
            </li>
          ))}
        </ul>
      </Section>

      <Section
        icon={ShieldAlert}
        iconClass="text-rose-500"
        title="Security Issues"
        count={security.length}
        emptyText="No security issues detected."
      >
        <ul className="space-y-3">
          {security.map((issue, i) => (
            <li key={`sec-${i}`} className={`${ui.inset} p-3 space-y-1.5`}>
              <div className="flex items-center gap-2 flex-wrap">
                <SeverityBadge level={issue.severity} />
                {issue.type && (
                  <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-300">{issue.type}</span>
                )}
              </div>
              <p className="text-xs font-medium text-slate-800 dark:text-slate-100">{issue.issue}</p>
              {issue.mitigation && (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">Mitigation: </span>
                  {issue.mitigation}
                </p>
              )}
            </li>
          ))}
        </ul>
      </Section>

      <Section
        icon={Zap}
        iconClass="text-cyan-500"
        title="Optimizations"
        count={optimizations.length}
        emptyText="No optimizations suggested."
      >
        <ul className="space-y-3">
          {optimizations.map((opt, i) => (
            <li key={`opt-${i}`} className={`${ui.inset} p-3 space-y-1.5`}>
              <div className="flex items-center gap-2 flex-wrap">
                <SeverityBadge level={opt.impact} prefix="impact" />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">{opt.title}</span>
              </div>
              {opt.description && <p className="text-xs text-slate-600 dark:text-slate-400">{opt.description}</p>}
            </li>
          ))}
        </ul>
      </Section>

      <Section
        icon={Lightbulb}
        iconClass="text-indigo-500"
        title="Suggestions"
        count={suggestions.length}
        emptyText="No further suggestions."
      >
        <ul className="space-y-2 list-disc pl-5">
          {suggestions.map((s, i) => (
            <li key={`sug-${i}`} className="text-xs text-slate-700 dark:text-slate-300">
              {s}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
