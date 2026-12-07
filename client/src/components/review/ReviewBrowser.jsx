import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import API, { getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useRealtimeEvent } from '../../hooks/useRealtime';
import { LANGUAGES } from '../../constants/languages';
import { buildReviewQuery, formatDate, REVIEW_STATUSES } from '../../utils/review';
import { ui } from '../ui/styles';
import { StatusBadge, ScorePill } from './Badges';
import {
  Search,
  Filter,
  Star,
  Trash2,
  ExternalLink,
  Code2,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  Loader2,
  AlertCircle,
  SlidersHorizontal,
  RotateCcw,
  Bug,
  ShieldAlert,
  GitPullRequest,
  Upload,
} from 'lucide-react';

const PAGE_SIZE = 8;
const SEARCH_DEBOUNCE_MS = 350;

const EMPTY_FILTERS = {
  search: '',
  keywords: '',
  language: 'All',
  status: '',
  sort: 'newest',
  minScore: '',
  maxScore: '',
  startDate: '',
  endDate: '',
};

/** Debounce a value (used for free-text inputs so typing doesn't fire a request per key). */
function useDebounced(value, delay) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/**
 * Searchable, filterable, paginated list of reviews that live-updates over the
 * socket. Used for the personal history (`/reviews`) and team boards
 * (`/teams/:id/reviews`).
 */
export default function ReviewBrowser({ endpoint, realtimeEvent, showAuthor = false, emptyHint }) {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [reviews, setReviews] = useState([]);
  const [pagination, setPagination] = useState({ totalPages: 1, totalCount: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const search = useDebounced(filters.search, SEARCH_DEBOUNCE_MS);
  const keywords = useDebounced(filters.keywords, SEARCH_DEBOUNCE_MS);
  const reviewsRef = useRef(reviews);
  useEffect(() => {
    reviewsRef.current = reviews;
  }, [reviews]);

  const { language, status, sort, minScore, maxScore, startDate, endDate } = filters;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = buildReviewQuery({
      page,
      limit: PAGE_SIZE,
      sort,
      search,
      keywords,
      language,
      status,
      minScore,
      maxScore,
      startDate,
      endDate,
    });
    API.get(endpoint, { params, signal: controller.signal })
      .then((res) => {
        setReviews(res.data.data.reviews || []);
        setPagination(res.data.data.pagination || { totalPages: 1, totalCount: 0 });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(getErrorMessage(err, 'Failed to load reviews.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [endpoint, page, sort, search, keywords, language, status, minScore, maxScore, startDate, endDate, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  // Live status/score updates. Unknown ids (new or newly shared reviews) trigger a
  // debounced reload of the first page.
  const reloadTimer = useRef(null);
  useEffect(() => () => clearTimeout(reloadTimer.current), []);
  useRealtimeEvent(realtimeEvent, (event) => {
    if (!event?.id) return;
    const known = reviewsRef.current.some((r) => r.id === event.id);
    if (known) {
      setReviews((prev) =>
        prev.map((r) =>
          r.id === event.id
            ? { ...r, status: event.status, score: event.score ?? r.score, title: event.title ?? r.title }
            : r
        )
      );
      // Completed reviews gain bug/security counts that the event does not carry.
      if (event.status === 'completed' || event.status === 'failed') {
        clearTimeout(reloadTimer.current);
        reloadTimer.current = setTimeout(reload, 800);
      }
    } else if (page === 1) {
      clearTimeout(reloadTimer.current);
      reloadTimer.current = setTimeout(reload, 500);
    }
  });

  const updateFilter = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };

  const resetFilters = () => {
    setFilters(EMPTY_FILTERS);
    setPage(1);
  };

  const handleToggleFavorite = async (reviewId, e) => {
    e.stopPropagation();
    try {
      const res = await API.post('/favorites/toggle', { reviewId });
      const isFavorite = res.data.data.isFavorite;
      setReviews((prev) => prev.map((r) => (r.id === reviewId ? { ...r, isFavorite } : r)));
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update favorite.'));
    }
  };

  const handleDelete = async (review, e) => {
    e.stopPropagation();
    if (!window.confirm(`Delete "${review.title}"? This cannot be undone.`)) return;
    try {
      await API.delete(`/reviews/${review.id}`);
      toast.success('Review deleted.');
      if (reviews.length === 1 && page > 1) setPage((p) => p - 1);
      else reload();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete review.'));
    }
  };

  const isMine = (review) => (review.author?.id ?? review.user) === user?.id;

  return (
    <div className="space-y-6">
      <div className={`${ui.card} p-5 space-y-4`}>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="relative md:col-span-4">
            <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-slate-400" />
            <input
              type="search"
              value={filters.search}
              onChange={(e) => updateFilter('search', e.target.value)}
              placeholder="Search by title or language..."
              aria-label="Search reviews"
              className={`${ui.inputSm} pl-10`}
            />
          </div>

          <div className="relative md:col-span-3 flex items-center">
            <Filter className="w-3.5 h-3.5 absolute left-3 text-slate-400" />
            <select
              value={filters.language}
              onChange={(e) => updateFilter('language', e.target.value)}
              aria-label="Filter by language"
              className={`${ui.inputSm} pl-9 cursor-pointer`}
            >
              <option value="All">Language: All</option>
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  Language: {lang}
                </option>
              ))}
            </select>
          </div>

          <div className="relative md:col-span-3 flex items-center">
            <ArrowUpDown className="w-3.5 h-3.5 absolute left-3 text-slate-400" />
            <select
              value={filters.sort}
              onChange={(e) => updateFilter('sort', e.target.value)}
              aria-label="Sort reviews"
              className={`${ui.inputSm} pl-9 cursor-pointer`}
            >
              <option value="newest">Sort: Newest</option>
              <option value="oldest">Sort: Oldest</option>
              <option value="score_desc">Sort: Highest Score</option>
              <option value="score_asc">Sort: Lowest Score</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className={`w-full py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                showAdvanced
                  ? 'bg-indigo-600/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/40'
                  : 'bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {showAdvanced ? 'Hide Filters' : 'Filters'}
            </button>
          </div>
        </div>

        {showAdvanced && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Keywords (full text)</label>
              <input
                type="text"
                value={filters.keywords}
                onChange={(e) => updateFilter('keywords', e.target.value)}
                placeholder="e.g. JWT, binary tree, SQL..."
                className={ui.inputSm}
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Status</label>
              <select value={filters.status} onChange={(e) => updateFilter('status', e.target.value)} className={`${ui.inputSm} cursor-pointer`}>
                <option value="">Any status</option>
                {REVIEW_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0).toUpperCase() + s.slice(1)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Score Range (0 - 100)</label>
              <div className="flex items-center space-x-2">
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={filters.minScore}
                  onChange={(e) => updateFilter('minScore', e.target.value)}
                  placeholder="Min"
                  aria-label="Minimum score"
                  className={`${ui.inputSm} w-1/2`}
                />
                <span className="text-slate-400 text-xs">-</span>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={filters.maxScore}
                  onChange={(e) => updateFilter('maxScore', e.target.value)}
                  placeholder="Max"
                  aria-label="Maximum score"
                  className={`${ui.inputSm} w-1/2`}
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Start Date</label>
              <input type="date" value={filters.startDate} onChange={(e) => updateFilter('startDate', e.target.value)} className={ui.inputSm} />
            </div>

            <div className="flex items-end space-x-2">
              <div className="flex-1">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">End Date</label>
                <input
                  type="date"
                  value={filters.endDate}
                  min={filters.startDate || undefined}
                  onChange={(e) => updateFilter('endDate', e.target.value)}
                  className={ui.inputSm}
                />
              </div>
              <button type="button" onClick={resetFilters} className={`${ui.secondaryButton} p-2`} title="Reset filters" aria-label="Reset filters">
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {loading && reviews.length === 0 ? (
        <div className="py-20 flex flex-col items-center justify-center space-y-3 text-indigo-500 dark:text-indigo-400">
          <Loader2 className="w-8 h-8 animate-spin" />
          <span className="text-xs font-medium">Loading reviews...</span>
        </div>
      ) : error ? (
        <div className={ui.errorBox} role="alert">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={reload} className="underline font-semibold cursor-pointer">
            Retry
          </button>
        </div>
      ) : reviews.length === 0 ? (
        <div className={`${ui.card} p-12 text-center space-y-4`}>
          <Code2 className="w-12 h-12 text-slate-400 dark:text-slate-600 mx-auto" />
          <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">No Matching Code Reviews</h3>
          <p className={`${ui.muted} max-w-sm mx-auto`}>{emptyHint || 'No reviews matched your filters. Try resetting them.'}</p>
          <button type="button" onClick={resetFilters} className={`${ui.secondaryButton} inline-flex`}>
            <RotateCcw className="w-4 h-4" /> Reset Filters
          </button>
        </div>
      ) : (
        <div className={`space-y-4 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          {reviews.map((item) => (
            <div
              key={item.id}
              role="link"
              tabIndex={0}
              onClick={() => navigate(`/reviews/${item.id}`)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') navigate(`/reviews/${item.id}`);
              }}
              className={`${ui.card} p-5 hover:border-indigo-500/40 cursor-pointer space-y-3 group focus:outline-none focus:ring-2 focus:ring-indigo-500/50`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="px-3 py-1 bg-indigo-600/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30 text-xs font-mono rounded-lg shrink-0">
                    {item.language}
                  </span>
                  <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-300 transition-colors truncate">
                    {item.title}
                  </h3>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                  {item.status === 'completed' ? <ScorePill score={item.score} /> : <StatusBadge status={item.status} />}
                  <button
                    type="button"
                    onClick={(e) => handleToggleFavorite(item.id, e)}
                    className={`p-2 rounded-xl transition-colors cursor-pointer ${
                      item.isFavorite
                        ? 'text-amber-500 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20'
                        : 'text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title={item.isFavorite ? 'Remove favorite' : 'Mark as favorite'}
                    aria-label={item.isFavorite ? 'Remove favorite' : 'Mark as favorite'}
                    aria-pressed={!!item.isFavorite}
                  >
                    <Star className={`w-4 h-4 ${item.isFavorite ? 'fill-current' : ''}`} />
                  </button>
                  {isMine(item) && (
                    <button
                      type="button"
                      onClick={(e) => handleDelete(item, e)}
                      className="p-2 text-slate-400 dark:text-slate-500 hover:text-rose-500 dark:hover:text-rose-400 hover:bg-rose-500/10 rounded-xl transition-colors cursor-pointer"
                      title="Delete review"
                      aria-label="Delete review"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                {showAuthor && item.author && (
                  <span className="flex items-center gap-1.5">
                    {item.author.profileImage && (
                      <img src={item.author.profileImage} alt="" className="w-5 h-5 rounded-full object-cover" />
                    )}
                    {item.author.name}
                  </span>
                )}
                {item.status === 'completed' && (
                  <>
                    <span className="flex items-center gap-1">
                      <Bug className="w-3.5 h-3.5 text-amber-500" /> {item.bugCount ?? 0} bugs
                    </span>
                    <span className="flex items-center gap-1">
                      <ShieldAlert className="w-3.5 h-3.5 text-rose-500" /> {item.securityIssueCount ?? 0} security
                    </span>
                  </>
                )}
                {item.source === 'github' && (
                  <span className="flex items-center gap-1">
                    <GitPullRequest className="w-3.5 h-3.5" /> GitHub PR
                  </span>
                )}
                {item.source === 'upload' && (
                  <span className="flex items-center gap-1">
                    <Upload className="w-3.5 h-3.5" /> File upload
                  </span>
                )}
                <span>{formatDate(item.createdAt)}</span>
                <span className="ml-auto text-indigo-600 dark:text-indigo-400 flex items-center gap-1 font-medium group-hover:translate-x-0.5 transition-transform">
                  View Analysis <ExternalLink className="w-3.5 h-3.5" />
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {!error && pagination.totalPages > 1 && (
        <div className="flex items-center justify-between pt-4 border-t border-slate-200 dark:border-slate-800">
          <p className={ui.muted}>
            Page <strong className="text-slate-800 dark:text-slate-200">{page}</strong> of{' '}
            <strong className="text-slate-800 dark:text-slate-200">{pagination.totalPages}</strong> ({pagination.totalCount} reviews)
          </p>
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(p - 1, 1))}
              disabled={page === 1 || loading}
              className={`${ui.secondaryButton} p-2`}
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(p + 1, pagination.totalPages))}
              disabled={page >= pagination.totalPages || loading}
              className={`${ui.secondaryButton} p-2`}
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
