import { CodeReview } from '../models/review.model.js';
import { Favorite } from '../models/favorite.model.js';
import { languageForFilename } from '../middleware/upload.middleware.js';
import {
  submitReview,
  retryReview,
  deleteReview as deleteReviewUseCase,
  shareReview as shareReviewUseCase,
} from '../services/review.service.js';
import { env } from '../config/env.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { ApiError } from '../utils/apiError.js';

// Express 5 forwards rejected promises to the error handler, so handlers are plain async functions.

const idempotencyKeyFrom = (req) => {
  const key = req.get('Idempotency-Key');
  if (!key) return null;
  if (!/^[\w-]{8,100}$/.test(key)) {
    throw new ApiError(400, 'Idempotency-Key must be 8-100 characters of [A-Za-z0-9_-].');
  }
  return key;
};

const optionsFrom = ({ checkSecurity, checkPerformance, checkCleanCode, calculateComplexity }) => ({
  checkSecurity,
  checkPerformance,
  checkCleanCode,
  calculateComplexity,
});

/**
 * Queue a snippet for review.
 * 202 Accepted: the review is created in `queued` state and completed
 * asynchronously; the client is notified over the socket (`review:updated`).
 * @route POST /api/reviews
 */
export const createCodeReview = async (req, res) => {
  const body = req.valid.body;
  const { review, created } = await submitReview({
    userId: req.user.id,
    title: body.title,
    language: body.language,
    code: body.codeSnippet,
    options: optionsFrom(body),
    teamId: body.teamId ?? null,
    idempotencyKey: idempotencyKeyFrom(req),
  });
  const status = created ? 202 : 200;
  res
    .status(status)
    .location(`/api/reviews/${review.id}`)
    .json(new ApiResponse(status, { review }, created ? 'Review queued.' : 'Review already submitted.'));
};

/**
 * Queue an uploaded source file for review.
 * @route POST /api/reviews/upload-file
 */
export const createCodeReviewFromFile = async (req, res) => {
  if (!req.file) throw new ApiError(400, 'Please upload a source file in the "codeFile" field.');
  const body = req.valid.body;

  const code = req.file.buffer.toString('utf8');
  if (code.includes('\u0000')) throw new ApiError(400, 'Binary files cannot be reviewed.');
  if (code.trim().length < 10) throw new ApiError(400, 'File must contain at least 10 characters of code.');
  if (code.length > env.REVIEW_MAX_CODE_CHARS) {
    throw new ApiError(400, `File must be at most ${env.REVIEW_MAX_CODE_CHARS} characters.`);
  }

  const { review, created } = await submitReview({
    userId: req.user.id,
    title: body.title || `Review: ${req.file.originalname}`.slice(0, 200),
    language: body.language || languageForFilename(req.file.originalname),
    code,
    options: optionsFrom(body),
    teamId: body.teamId ?? null,
    source: 'upload',
    sourceMetadata: { filename: req.file.originalname, bytes: req.file.size },
    idempotencyKey: idempotencyKeyFrom(req),
  });
  const status = created ? 202 : 200;
  res.status(status).json(new ApiResponse(status, { review }, 'Review queued.'));
};

/** @route GET /api/reviews/analytics */
export const getReviewAnalytics = async (req, res) => {
  const analytics = await CodeReview.analyticsForUser(req.user.id);
  res.json(new ApiResponse(200, analytics, 'Analytics retrieved.'));
};

/** @route GET /api/reviews/:id (owner, or a member of the team it is shared with) */
export const getReviewById = async (req, res) => {
  const review = await CodeReview.findReadable(req.valid.params.id, req.user.id);
  if (!review) throw new ApiError(404, 'Code review not found.');
  const fav = await Favorite.findOne({ user: req.user.id, review: review.id });
  res.json(
    new ApiResponse(
      200,
      { review: { ...review, isFavorite: Boolean(fav), isOwner: review.user === req.user.id } },
      'Review retrieved.'
    )
  );
};

/** @route GET /api/reviews */
export const getUserReviews = async (req, res) => {
  const q = req.valid.query;
  const { reviews, totalCount } = await CodeReview.search({
    userId: req.user.id,
    keywords: q.keywords,
    search: q.title || q.search,
    language: q.language,
    status: q.status,
    minScore: q.minScore,
    maxScore: q.maxScore,
    startDate: q.startDate,
    endDate: q.endDate,
    sort: q.sort,
    offset: (q.page - 1) * q.limit,
    limit: q.limit,
  });

  const favIds = new Set((await Favorite.findByUser(req.user.id)).map((f) => String(f.review)));
  res.json(
    new ApiResponse(
      200,
      {
        reviews: reviews.map((r) => ({ ...r, isFavorite: favIds.has(r.id) })),
        pagination: {
          totalCount,
          totalPages: Math.max(1, Math.ceil(totalCount / q.limit)),
          currentPage: q.page,
          limit: q.limit,
        },
      },
      'Reviews retrieved.'
    )
  );
};

/** @route POST /api/reviews/:id/retry */
export const retryFailedReview = async (req, res) => {
  const review = await retryReview(req.valid.params.id, req.user.id);
  res.status(202).json(new ApiResponse(202, { review }, 'Review re-queued.'));
};

/** @route PUT /api/reviews/:id/team (share to a team board, or `teamId: null` to unshare) */
export const shareReview = async (req, res) => {
  const review = await shareReviewUseCase(req.valid.params.id, req.user.id, req.valid.body.teamId);
  res.json(new ApiResponse(200, { review }, review.teamId ? 'Review shared with team.' : 'Review unshared.'));
};

/** @route DELETE /api/reviews/:id */
export const deleteReview = async (req, res) => {
  await deleteReviewUseCase(req.valid.params.id, req.user.id);
  res.json(new ApiResponse(200, null, 'Code review deleted.'));
};
