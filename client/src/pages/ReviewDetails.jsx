import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import API, { getErrorMessage } from '../services/api';
import { useToast } from '../context/ToastContext';
import { useRealtime, useRealtimeEvent } from '../hooks/useRealtime';
import { SOCKET_EVENTS } from '../services/socket';
import useTeams from '../hooks/useTeams';
import LazyCodeEditor from '../components/LazyCodeEditor';
import Markdown from '../components/ui/Markdown';
import { ui } from '../components/ui/styles';
import { StatusBadge } from '../components/review/Badges';
import ReviewFindings from '../components/review/ReviewFindings';
import CommentsPanel from '../components/review/CommentsPanel';
import { downloadBlob, fileSlug, formatDate, isPendingStatus } from '../utils/review';
import {
  AlertTriangle,
  BookOpen,
  Sliders,
  Sparkles,
  ArrowLeft,
  Copy,
  Check,
  Download,
  Loader2,
  FileCode,
  Layers,
  Activity,
  Star,
  FileText,
  RotateCcw,
  Trash2,
  Users,
  GitPullRequest,
  Cpu,
  Clock,
  XCircle,
  Wifi,
  WifiOff,
} from 'lucide-react';

const POLL_INTERVAL_OFFLINE_MS = 3_000;
const POLL_INTERVAL_ONLINE_MS = 15_000; // safety net in case a socket event is missed

const isSafeGithubUrl = (url) => typeof url === 'string' && /^https:\/\/github\.com\//i.test(url);

function CopyButton({ text, label = 'Copy' }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(text || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Clipboard access was denied.');
    }
  };
  return (
    <button
      type="button"
      onClick={onCopy}
      className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white flex items-center gap-1 cursor-pointer"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
      {copied ? 'Copied' : label}
    </button>
  );
}

function PendingState({ review, connected }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const startedAt = new Date(review.createdAt).getTime() || now;
  const elapsed = Math.max(0, Math.round((now - startedAt) / 1000));
  const steps = [
    { key: 'queued', label: 'Queued' },
    { key: 'processing', label: 'AI analysis' },
    { key: 'completed', label: 'Report ready' },
  ];
  const activeIndex = review.status === 'processing' ? 1 : 0;

  return (
    <div className={`${ui.card} p-8 space-y-6 text-center`} role="status" aria-live="polite">
      <div className="inline-flex p-4 rounded-full bg-indigo-600/10 border border-indigo-500/30">
        <Loader2 className="w-10 h-10 text-indigo-500 dark:text-indigo-400 animate-spin" />
      </div>
      <div className="space-y-1">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
          {review.status === 'processing' ? 'The AI is reviewing your code...' : 'Waiting for an available AI worker...'}
        </h2>
        <p className={ui.muted}>
          Elapsed {Math.floor(elapsed / 60)}m {String(elapsed % 60).padStart(2, '0')}s. You can leave this page; we'll notify
          you when the report is ready.
        </p>
      </div>
      <ol className="flex items-center justify-center gap-2 sm:gap-4">
        {steps.map((step, i) => (
          <li key={step.key} className="flex items-center gap-2 sm:gap-4">
            <span
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] font-semibold ${
                i < activeIndex
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                  : i === activeIndex
                  ? 'bg-indigo-600/15 border-indigo-500/40 text-indigo-600 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-800 text-slate-400'
              }`}
            >
              {i < activeIndex ? <Check className="w-3.5 h-3.5" /> : i === activeIndex ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              {step.label}
            </span>
            {i < steps.length - 1 && <span className="w-6 sm:w-10 h-px bg-slate-300 dark:bg-slate-700" />}
          </li>
        ))}
      </ol>
      <p className="text-[11px] text-slate-400 flex items-center justify-center gap-1.5">
        {connected ? <Wifi className="w-3.5 h-3.5 text-emerald-500" /> : <WifiOff className="w-3.5 h-3.5 text-amber-500" />}
        {connected ? 'Live updates connected' : 'Live updates unavailable — checking every few seconds'}
      </p>
    </div>
  );
}

export default function ReviewDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { connected } = useRealtime();

  const [review, setReview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('split');
  const [busy, setBusy] = useState(''); // '' | 'pdf' | 'docx' | 'retry' | 'delete' | 'share' | 'favorite'
  const mountedRef = useRef(true);

  const isOwner = !!review?.isOwner;
  const { teams } = useTeams({ enabled: isOwner });
  const pending = isPendingStatus(review?.status);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Initial load (and on navigation between reviews).
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setReview(null);
    API.get(`/reviews/${id}`, { signal: controller.signal })
      .then((res) => setReview(res.data.data.review))
      .catch((err) => {
        if (!controller.signal.aborted) setError(getErrorMessage(err, 'Failed to load code review details.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id]);

  const refetch = useCallback(async () => {
    try {
      const res = await API.get(`/reviews/${id}`);
      if (mountedRef.current) setReview(res.data.data.review);
    } catch (err) {
      if (mountedRef.current && err.response?.status === 404) setError('This review no longer exists.');
    }
  }, [id]);

  // Live state changes (owner gets review:updated, team members get team:review_updated).
  const onReviewEvent = (event) => {
    if (event?.id !== id) return;
    if (event.status === 'completed' || event.status === 'failed') {
      refetch(); // the event carries no findings/code; load the full report
    } else {
      setReview((prev) => (prev ? { ...prev, status: event.status } : prev));
    }
  };
  useRealtimeEvent(SOCKET_EVENTS.REVIEW_UPDATED, onReviewEvent);
  useRealtimeEvent(SOCKET_EVENTS.TEAM_REVIEW_UPDATED, onReviewEvent);

  // Polling fallback while the review is pending.
  useEffect(() => {
    if (!pending) return undefined;
    let cancelled = false;
    let timer;
    const interval = connected ? POLL_INTERVAL_ONLINE_MS : POLL_INTERVAL_OFFLINE_MS;
    const tick = async () => {
      await refetch();
      if (!cancelled) timer = setTimeout(tick, interval);
    };
    timer = setTimeout(tick, interval);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pending, connected, refetch]);

  const handleToggleFavorite = async () => {
    setBusy('favorite');
    try {
      const res = await API.post('/favorites/toggle', { reviewId: id });
      setReview((prev) => ({ ...prev, isFavorite: res.data.data.isFavorite }));
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update favorite.'));
    } finally {
      setBusy('');
    }
  };

  const handleRetry = async () => {
    setBusy('retry');
    try {
      const res = await API.post(`/reviews/${id}/retry`);
      setReview((prev) => ({ ...prev, ...res.data.data.review, isOwner: prev.isOwner, isFavorite: prev.isFavorite }));
      toast.info('Review re-queued.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to retry the review.'));
    } finally {
      setBusy('');
    }
  };

  const handleShare = async (teamId) => {
    setBusy('share');
    try {
      const res = await API.put(`/reviews/${id}/team`, { teamId: teamId || null });
      setReview((prev) => ({ ...prev, teamId: res.data.data.review?.teamId ?? (teamId || null) }));
      toast.success(teamId ? 'Review shared with the team board.' : 'Review is private again.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update sharing.'));
    } finally {
      setBusy('');
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Delete "${review.title}"? This cannot be undone.`)) return;
    setBusy('delete');
    try {
      await API.delete(`/reviews/${id}`);
      toast.success('Review deleted.');
      navigate('/history', { replace: true });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete review.'));
      setBusy('');
    }
  };

  const downloadBackendReport = async (format) => {
    setBusy(format);
    try {
      const response = await API.get(`/reports/${id}/${format}`, { responseType: 'blob' });
      downloadBlob(new Blob([response.data]), `CodeReview_${fileSlug(review.title)}.${format}`);
    } catch {
      toast.error(`Failed to download ${format.toUpperCase()} report.`);
    } finally {
      setBusy('');
    }
  };

  const downloadMarkdownReport = () => {
    const lang = (review.language || '').toLowerCase();
    const list = (items, fmt) => (items?.length ? items.map(fmt).join('\n') : '_None_');
    const content = `# AI Code Review Report: ${review.title}
**Language:** ${review.language}
**Score:** ${review.score ?? 'N/A'}/100
**Date:** ${formatDate(review.completedAt || review.createdAt)}

## Summary
${review.aiFeedback || 'N/A'}

## Complexity
- **Time:** ${review.complexity?.timeComplexity || 'N/A'}
- **Space:** ${review.complexity?.spaceComplexity || 'N/A'}
- **Cyclomatic:** ${review.complexity?.cyclomaticComplexity ?? 'N/A'}

## Bugs
${list(review.bugs, (b) => `- [${b.severity}]${b.line ? ` (line ${b.line})` : ''} ${b.issue}${b.suggestion ? ` — Fix: ${b.suggestion}` : ''}`)}

## Security Issues
${list(review.securityIssues, (s) => `- [${s.severity}] ${s.type ? `${s.type}: ` : ''}${s.issue}${s.mitigation ? ` — Mitigation: ${s.mitigation}` : ''}`)}

## Optimizations
${list(review.optimizations, (o) => `- [impact: ${o.impact}] **${o.title}** — ${o.description || ''}`)}

## Suggestions
${list(review.suggestions, (s) => `- ${s}`)}

## Original Code
\`\`\`${lang}
${review.originalCode || ''}
\`\`\`

## Optimized Code
\`\`\`${lang}
${review.reviewedCode || ''}
\`\`\`
`;
    downloadBlob(new Blob([content], { type: 'text/markdown;charset=utf-8' }), `CodeReview_${fileSlug(review.title)}.md`);
  };

  if (loading) {
    return (
      <div className="min-h-[65vh] flex items-center justify-center">
        <div className="flex items-center space-x-3 text-indigo-500 dark:text-indigo-400 font-medium">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span>Loading review...</span>
        </div>
      </div>
    );
  }

  if (error || !review) {
    return (
      <div className={`${ui.card} p-8 text-center space-y-4 max-w-lg mx-auto my-12`}>
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Report Not Found</h2>
        <p className={ui.muted}>{error || 'Unable to retrieve analysis results.'}</p>
        <Link to="/history" className={`${ui.secondaryButton} inline-flex`}>
          <ArrowLeft className="w-4 h-4" /> Back to Review History
        </Link>
      </div>
    );
  }

  const completed = review.status === 'completed';
  const failed = review.status === 'failed';
  const optimizedCode = review.reviewedCode || '';
  const github = review.source === 'github' ? review.sourceMetadata || {} : null;
  const scoreColor =
    review.score >= 85
      ? 'border-emerald-500/40'
      : review.score >= 70
      ? 'border-amber-500/40'
      : 'border-rose-500/40';
  const tabClass = (tab) =>
    `px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
      activeTab === tab ? 'bg-indigo-600 text-white' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
    }`;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-2 min-w-0">
          <Link to="/history" className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 font-medium">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Reviews
          </Link>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white flex flex-wrap items-center gap-3 break-words">
            {review.title}
            <span className="px-3 py-1 bg-indigo-600/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/30 text-xs font-mono rounded-lg">
              {review.language}
            </span>
            <StatusBadge status={review.status} />
          </h1>
          <p className={`${ui.muted} flex flex-wrap items-center gap-x-4 gap-y-1`}>
            <span>Submitted {formatDate(review.createdAt, true)}</span>
            {github && (
              <span className="flex items-center gap-1">
                <GitPullRequest className="w-3.5 h-3.5" />
                {isSafeGithubUrl(github.prUrl) ? (
                  <a href={github.prUrl} target="_blank" rel="noopener noreferrer" className="text-indigo-600 dark:text-indigo-400 hover:underline">
                    {github.repository}#{github.prNumber}
                  </a>
                ) : (
                  <span>
                    {github.repository}#{github.prNumber}
                  </span>
                )}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleFavorite}
            disabled={busy === 'favorite'}
            aria-pressed={!!review.isFavorite}
            className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50 ${
              review.isFavorite
                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <Star className={`w-4 h-4 ${review.isFavorite ? 'fill-current' : ''}`} />
            {review.isFavorite ? 'Bookmarked' : 'Add Favorite'}
          </button>

          {completed && (
            <>
              <button type="button" onClick={() => downloadBackendReport('pdf')} disabled={!!busy} className={ui.secondaryButton}>
                {busy === 'pdf' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4 text-rose-500" />} PDF
              </button>
              <button type="button" onClick={() => downloadBackendReport('docx')} disabled={!!busy} className={ui.secondaryButton}>
                {busy === 'docx' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCode className="w-4 h-4 text-cyan-500" />} DOCX
              </button>
              <button type="button" onClick={downloadMarkdownReport} className={ui.secondaryButton}>
                <Download className="w-4 h-4" /> MD
              </button>
            </>
          )}

          {isOwner && (
            <button type="button" onClick={handleDelete} disabled={!!busy} className={ui.dangerButton}>
              {busy === 'delete' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />} Delete
            </button>
          )}
        </div>
      </div>

      {/* Owner: team sharing */}
      {isOwner && (
        <div className={`${ui.card} p-4 flex flex-col sm:flex-row sm:items-center gap-3`}>
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-2">
            <Users className="w-4 h-4 text-indigo-500" /> Team board
          </span>
          <select
            value={review.teamId || ''}
            onChange={(e) => handleShare(e.target.value)}
            disabled={busy === 'share'}
            aria-label="Share to team"
            className={`${ui.inputSm} sm:max-w-xs cursor-pointer`}
          >
            <option value="">Private (only me)</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                Shared with {team.name}
              </option>
            ))}
            {review.teamId && !teams.some((t) => t.id === review.teamId) && (
              <option value={review.teamId}>Shared with a team</option>
            )}
          </select>
          {busy === 'share' && <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />}
          {teams.length === 0 && (
            <span className={ui.muted}>
              <Link to="/teams" className="text-indigo-600 dark:text-indigo-400 hover:underline">
                Create a team
              </Link>{' '}
              to share reviews.
            </span>
          )}
        </div>
      )}

      {pending && <PendingState review={review} connected={connected} />}

      {failed && (
        <div className={`${ui.card} p-6 border-rose-500/40 space-y-3`} role="alert">
          <h2 className="text-sm font-bold text-rose-600 dark:text-rose-400 flex items-center gap-2">
            <XCircle className="w-5 h-5" /> Analysis failed
          </h2>
          <p className="text-xs text-slate-700 dark:text-slate-300">{review.errorMessage || 'The AI provider could not complete this review.'}</p>
          {isOwner && (
            <button type="button" onClick={handleRetry} disabled={busy === 'retry'} className={ui.primaryButton}>
              {busy === 'retry' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />} Retry review
            </button>
          )}
        </div>
      )}

      {completed && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
            <div className={`${ui.card} p-6 flex flex-col items-center justify-center text-center space-y-3`}>
              <div className={`w-28 h-28 rounded-full border-4 ${scoreColor} flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950/80`}>
                <span className="text-3xl font-extrabold text-slate-900 dark:text-white">{review.score ?? '-'}</span>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider">/ 100</span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Overall Quality Score</h3>
                <p className={`${ui.muted} mt-0.5`}>
                  {review.score >= 85 ? 'Excellent code quality' : review.score >= 70 ? 'Good, minor improvements needed' : 'Refactoring recommended'}
                </p>
              </div>
            </div>

            <div className="md:col-span-3 grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[
                { label: 'Time Complexity', value: review.complexity?.timeComplexity, icon: Activity, tone: 'text-indigo-600 dark:text-indigo-300' },
                { label: 'Space Complexity', value: review.complexity?.spaceComplexity, icon: Layers, tone: 'text-cyan-600 dark:text-cyan-300' },
                { label: 'Cyclomatic Complexity', value: review.complexity?.cyclomaticComplexity, icon: Sliders, tone: 'text-emerald-600 dark:text-emerald-300' },
              ].map(({ label, value, icon: Icon, tone }) => (
                <div key={label} className={`${ui.card} p-5 space-y-2 flex flex-col justify-between`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</span>
                    <Icon className={`w-4 h-4 ${tone}`} />
                  </div>
                  <p className={`text-xl font-bold font-mono ${tone} break-words`}>{value ?? 'N/A'}</p>
                </div>
              ))}
            </div>
          </div>

          <section className={`${ui.card} p-6 space-y-3`}>
            <h2 className={ui.h2}>
              <BookOpen className="w-4 h-4 text-indigo-500 dark:text-indigo-400" /> Executive Summary
            </h2>
            <div className={`${ui.inset} p-4`}>
              <Markdown>{review.aiFeedback || 'No summary provided.'}</Markdown>
            </div>
          </section>

          <ReviewFindings review={review} />
        </>
      )}

      {/* Code */}
      <section className={`${ui.card} overflow-hidden`}>
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
          {completed && optimizedCode ? (
            <>
              <button type="button" onClick={() => setActiveTab('split')} className={tabClass('split')}>
                Side-by-Side
              </button>
              <button type="button" onClick={() => setActiveTab('optimized')} className={tabClass('optimized')}>
                Optimized Code
              </button>
              <button type="button" onClick={() => setActiveTab('original')} className={tabClass('original')}>
                Original Code
              </button>
            </>
          ) : (
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <FileCode className="w-4 h-4" /> Submitted Code
            </span>
          )}
        </div>

        {completed && optimizedCode && activeTab === 'split' ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 p-4">
            <div className="space-y-2 min-w-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <FileCode className="w-3.5 h-3.5" /> Original
                </span>
                <CopyButton text={review.originalCode} />
              </div>
              <LazyCodeEditor value={review.originalCode} language={review.language} readOnly maxHeight="560px" />
            </div>
            <div className="space-y-2 min-w-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" /> Optimized (AI refactored)
                </span>
                <CopyButton text={optimizedCode} />
              </div>
              <LazyCodeEditor value={optimizedCode} language={review.language} readOnly maxHeight="560px" />
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-2">
            {(() => {
              const showOptimized = completed && optimizedCode && activeTab === 'optimized';
              const code = showOptimized ? optimizedCode : review.originalCode;
              return (
                <>
                  <div className="flex justify-end">
                    <CopyButton text={code} label="Copy code" />
                  </div>
                  <LazyCodeEditor value={code} language={review.language} readOnly maxHeight="640px" />
                </>
              );
            })()}
          </div>
        )}
      </section>

      {/* Metadata */}
      {(completed || failed) && (review.provider || review.model || review.latencyMs) && (
        <div className={`${ui.card} p-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500 dark:text-slate-400`}>
          <span className="flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5" /> {review.provider || 'unknown'}
            {review.model ? ` / ${review.model}` : ''}
          </span>
          {review.latencyMs != null && (
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" /> {(review.latencyMs / 1000).toFixed(1)}s analysis
            </span>
          )}
          {review.completedAt && <span>Completed {formatDate(review.completedAt, true)}</span>}
          <span>Source: {review.source || 'web'}</span>
        </div>
      )}

      <CommentsPanel reviewId={review.id} maxLine={review.originalCode ? review.originalCode.split('\n').length : undefined} />
    </div>
  );
}
