import { Queue } from 'bullmq';
import { createRedisConnection, isRedisEnabled } from '../lib/redis.js';
import { logger } from '../lib/logger.js';

/**
 * Job queues.
 *
 * With Redis (always, in production) jobs go to BullMQ and are processed by the
 * separate worker process, so a slow model call never ties up an API instance
 * and a crashed worker's jobs are retried by another.
 *
 * Without Redis (local development and unit tests) jobs run in-process on the
 * next tick through the same processor functions, so behaviour is identical
 * apart from durability.
 */

export const QUEUES = Object.freeze({
  REVIEW: 'code-review',
  GITHUB: 'github-pr',
});

export const DEFAULT_JOB_OPTIONS = Object.freeze({
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 3_600, count: 1_000 },
  removeOnFail: { age: 7 * 24 * 3_600 },
});

const queues = new Map();
const inlineHandlers = new Map();

const getQueue = (name) => {
  if (!queues.has(name)) {
    queues.set(
      name,
      new Queue(name, {
        connection: createRedisConnection({ name: `queue:${name}`, forBullMQ: true }),
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      })
    );
  }
  return queues.get(name);
};

/** Register the in-process handler used when Redis is unavailable. */
export const registerInlineHandler = (queueName, handler) => inlineHandlers.set(queueName, handler);

const runInline = (queueName, data) => {
  const handler = inlineHandlers.get(queueName);
  if (!handler) {
    logger.error({ queueName }, 'No inline handler registered; job dropped');
    return;
  }
  setImmediate(async () => {
    // Mirror BullMQ semantics closely enough for development: retry, then final failure.
    for (let attempt = 1; attempt <= DEFAULT_JOB_OPTIONS.attempts; attempt += 1) {
      try {
        await handler(data, { attemptsMade: attempt - 1, attempts: DEFAULT_JOB_OPTIONS.attempts });
        return;
      } catch (err) {
        if (err?.name === 'UnrecoverableError' || attempt === DEFAULT_JOB_OPTIONS.attempts) {
          logger.error({ err: err.message, queueName }, 'Inline job failed');
          return;
        }
      }
    }
  });
};

/**
 * Enqueue a review. The job id is derived from the review id, so enqueueing the
 * same review twice is a no-op in BullMQ rather than a duplicate model call.
 */
export const enqueueReview = async (reviewId, { replace = false } = {}) => {
  if (!isRedisEnabled()) return runInline(QUEUES.REVIEW, { reviewId });
  const queue = getQueue(QUEUES.REVIEW);
  const jobId = `review-${reviewId}`;
  if (replace) await queue.remove(jobId).catch(() => {});
  await queue.add('review', { reviewId }, { jobId });
};

export const enqueueGithubPr = async (payload) => {
  if (!isRedisEnabled()) return runInline(QUEUES.GITHUB, payload);
  await getQueue(QUEUES.GITHUB).add('pull_request', payload, {
    // One job per delivery; GitHub redeliveries are deduplicated upstream too.
    jobId: `gh-${payload.deliveryId}`,
    attempts: 4,
  });
};

export const getQueueHealth = async () => {
  if (!isRedisEnabled()) return { mode: 'inline' };
  const counts = await getQueue(QUEUES.REVIEW).getJobCounts('waiting', 'active', 'delayed', 'failed');
  return { mode: 'bullmq', review: counts };
};

export const closeQueues = async () => {
  await Promise.allSettled([...queues.values()].map((q) => q.close()));
  queues.clear();
};
