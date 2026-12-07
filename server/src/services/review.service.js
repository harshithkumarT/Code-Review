import { CodeReview } from '../models/review.model.js';
import { ReviewHistory } from '../models/history.model.js';
import { Team } from '../models/team.model.js';
import { enqueueReview } from '../queues/index.js';
import { publishReviewUpdate } from '../realtime/publisher.js';
import { invalidateUser, invalidateTeam } from './cache.service.js';
import { ApiError } from '../utils/apiError.js';

/**
 * Review use-cases. Controllers and the GitHub integration go through here, so
 * the rules (team membership, idempotency, cache invalidation, notifications)
 * live in one place.
 */

export const invalidateReviewCaches = async (review) => {
  await Promise.all([
    invalidateUser(review.user),
    review.teamId ? invalidateTeam(review.teamId) : Promise.resolve(),
  ]);
};

/**
 * Accept a review request: persist it as `queued` and hand it to the queue.
 * Returns immediately; the result arrives over the socket (or by polling).
 */
export const submitReview = async ({
  userId,
  title,
  language,
  code,
  options = {},
  teamId = null,
  source = 'web',
  sourceMetadata = {},
  idempotencyKey = null,
}) => {
  if (teamId && !(await Team.isMember(teamId, userId))) {
    throw new ApiError(403, 'You are not a member of that team.');
  }

  const { review, created } = await CodeReview.createQueued({
    userId,
    teamId,
    title,
    language,
    code,
    source,
    sourceMetadata: { ...sourceMetadata, options },
    idempotencyKey,
  });

  if (created) {
    await ReviewHistory.create({ user: userId, review: review.id, action: 'created', metadata: { source } });
    await enqueueReview(review.id);
    await invalidateReviewCaches(review);
    publishReviewUpdate(review);
  }
  return { review, created };
};

export const retryReview = async (reviewId, userId) => {
  const review = await CodeReview.resetForRetry(reviewId, userId);
  if (!review) throw new ApiError(409, 'Only failed reviews you own can be retried.');
  await enqueueReview(review.id, { replace: true });
  await invalidateReviewCaches(review);
  publishReviewUpdate(review);
  return review;
};

export const deleteReview = async (reviewId, userId) => {
  const deleted = await CodeReview.deleteOwned(reviewId, userId);
  if (!deleted) throw new ApiError(404, 'Code review not found.');
  // History rows cascade with the review. (The old code inserted a 'deleted'
  // history row *after* deleting the review, which violated the foreign key and
  // turned every successful delete into a 500.)
  await invalidateReviewCaches({ user: userId, teamId: deleted.teamId });
};

export const shareReview = async (reviewId, userId, teamId) => {
  if (teamId && !(await Team.isMember(teamId, userId))) {
    throw new ApiError(403, 'You are not a member of that team.');
  }
  const before = await CodeReview.findOne({ _id: reviewId, user: userId });
  if (!before) throw new ApiError(404, 'Code review not found.');
  const review = await CodeReview.setTeam(reviewId, userId, teamId);
  await ReviewHistory.create({ user: userId, review: reviewId, action: 'shared', metadata: { teamId } });
  await Promise.all([
    invalidateReviewCaches(review),
    before.teamId && before.teamId !== teamId ? invalidateTeam(before.teamId) : Promise.resolve(),
  ]);
  publishReviewUpdate(review);
  return review;
};
