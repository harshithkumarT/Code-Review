import { Worker, Queue } from 'bullmq';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { createRedisConnection } from '../lib/redis.js';
import { QUEUES, DEFAULT_JOB_OPTIONS, enqueueReview } from '../queues/index.js';
import { CodeReview } from '../models/review.model.js';
import { publishReviewUpdate } from '../realtime/publisher.js';
import { invalidateReviewCaches } from '../services/review.service.js';
import { processReviewJob } from './review.processor.js';
import { processGithubPrJob } from './github.processor.js';

const STUCK_AFTER_MINUTES = 15;

/**
 * Recover reviews whose job was lost (e.g. Redis data loss, or a crash between
 * the database insert and the enqueue). Re-enqueueing is safe: job ids are
 * derived from review ids and the processor is idempotent.
 */
export const sweepStuckReviews = async () => {
  const stuck = await CodeReview.findStuck(STUCK_AFTER_MINUTES);
  for (const r of stuck) {
    if (r.attempts >= DEFAULT_JOB_OPTIONS.attempts) {
      const failed = await CodeReview.markFailed(r.id, 'Review timed out. Please retry.');
      if (failed) {
        await invalidateReviewCaches(failed);
        publishReviewUpdate(failed);
      }
    } else {
      await enqueueReview(r.id);
    }
  }
  if (stuck.length) logger.warn({ count: stuck.length }, 'Recovered stuck reviews');
  return stuck.length;
};

const jobContext = (job) => ({ attemptsMade: job.attemptsMade, attempts: job.opts.attempts ?? 1 });

/** Start BullMQ workers in this process. Returns a `close()` for graceful shutdown. */
export const startWorkers = async () => {
  const common = {
    concurrency: env.WORKER_CONCURRENCY,
    // BullMQ renews the lock while the job runs; this bounds how long a crashed worker holds a job.
    lockDuration: 60_000,
  };

  const reviewWorker = new Worker(
    QUEUES.REVIEW,
    async (job) => (job.name === 'sweep' ? sweepStuckReviews() : processReviewJob(job.data, jobContext(job))),
    { ...common, connection: createRedisConnection({ name: 'worker:review', forBullMQ: true }) }
  );

  const githubWorker = new Worker(QUEUES.GITHUB, async (job) => processGithubPrJob(job.data, jobContext(job)), {
    ...common,
    concurrency: Math.max(1, Math.floor(env.WORKER_CONCURRENCY / 2)),
    connection: createRedisConnection({ name: 'worker:github', forBullMQ: true }),
  });

  for (const w of [reviewWorker, githubWorker]) {
    w.on('failed', (job, err) => logger.warn({ queue: w.name, jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message }, 'Job failed'));
    w.on('error', (err) => logger.error({ queue: w.name, err: err.message }, 'Worker error'));
  }

  // Repeatable sweep: BullMQ guarantees one run per interval across all worker replicas.
  const scheduler = new Queue(QUEUES.REVIEW, { connection: createRedisConnection({ name: 'scheduler', forBullMQ: true }) });
  await scheduler.upsertJobScheduler('stuck-review-sweeper', { every: 5 * 60 * 1000 }, { name: 'sweep', opts: { attempts: 1 } });

  logger.info({ concurrency: env.WORKER_CONCURRENCY }, 'Workers started');

  return {
    async close() {
      // close() waits for in-flight jobs to finish (they are not abandoned mid-model-call).
      await Promise.allSettled([reviewWorker.close(), githubWorker.close(), scheduler.close()]);
    },
  };
};
