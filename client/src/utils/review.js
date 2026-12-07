export const REVIEW_STATUSES = ['queued', 'processing', 'completed', 'failed'];

export const isPendingStatus = (status) => status === 'queued' || status === 'processing';

/**
 * Build GET /reviews (or /teams/:id/reviews) query params from UI filter state,
 * omitting empty values so the API applies its defaults.
 */
export const buildReviewQuery = ({ page, limit, sort, search, keywords, language, status, minScore, maxScore, startDate, endDate }) => {
  const params = { page, limit, sort };
  const optional = { search, keywords, language, status, minScore, maxScore, startDate, endDate };
  Object.entries(optional).forEach(([key, value]) => {
    if (value === undefined || value === null) return;
    const trimmed = typeof value === 'string' ? value.trim() : value;
    if (trimmed === '' || trimmed === 'All') return;
    params[key] = trimmed;
  });
  return params;
};

export const formatDate = (value, withTime = false) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return withTime ? date.toLocaleString() : date.toLocaleDateString();
};

/** "3 min ago"-style relative time for recent events. */
export const timeAgo = (value) => {
  const date = new Date(value);
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (Number.isNaN(seconds)) return '';
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return date.toLocaleDateString();
};

/** Safe file name fragment from a review title. */
export const fileSlug = (title) => (title || 'review').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 80) || 'review';

/** Trigger a browser download for a Blob. */
export const downloadBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
