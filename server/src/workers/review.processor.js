import { UnrecoverableError } from 'bullmq';
import { CodeReview } from '../models/review.model.js';
import { generateCodeReview, AIProviderError } from '../services/ai.service.js';
import { invalidateReviewCaches } from '../services/review.service.js';
import { publishReviewUpdate } from '../realtime/publisher.js';
import { logger } from '../lib/logger.js';

/**
 * Process one review job.
 *
 * Idempotent: `markProcessing` refuses to claim a review that is already
 * completed, so a job delivered twice (worker crash after the model call but
 * before the ack) costs at most one extra model call and never double-writes.
 *
 * A failure is recorded on the review only when it is final (no retries left or
 * not retryable); intermediate failures leave the review `processing` so the UI
 * keeps showing progress while BullMQ backs off and retries.
 */
export const processReviewJob = async ({ reviewId }, { attemptsMade = 0, attempts = 1 } = {}) => {
  const review = await CodeReview.markProcessing(reviewId);
  if (!review) {
    logger.info({ reviewId }, 'Review already completed or deleted; skipping job');
    return { skipped: true };
  }
  publishReviewUpdate(review);

  try {
    const result = await generateCodeReview(
      review.originalCode,
      review.language,
      review.sourceMetadata?.options ?? {}
    );
    const completed = await CodeReview.markCompleted(reviewId, result);
    if (!completed) return { skipped: true }; // deleted while the model was running

    await invalidateReviewCaches(completed);
    publishReviewUpdate(completed);
    logger.info(
      { reviewId, provider: result.provider, model: result.model, latencyMs: result.latencyMs, score: completed.score },
      'Review completed'
    );
    return { score: completed.score };
  } catch (err) {
    const retryable = !(err instanceof AIProviderError) || err.retryable;
    const finalAttempt = !retryable || attemptsMade + 1 >= attempts;
    logger.warn({ reviewId, err: err.message, attemptsMade, finalAttempt }, 'Review attempt failed');

    if (finalAttempt) {
      // Users only ever see a stable message. Provider error bodies (which can
      // include upstream request details) stay in the logs above.
      const message = retryable
        ? 'The AI service is temporarily unavailable. Please retry in a few minutes.'
        : 'The review could not be generated. Please retry; if it keeps failing, contact support.';
      const failed = await CodeReview.markFailed(reviewId, message);
      if (failed) {
        await invalidateReviewCaches(failed);
        publishReviewUpdate(failed);
      }
      if (!retryable) throw new UnrecoverableError(err.message);
    }
    throw err;
  }
};
