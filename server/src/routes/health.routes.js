import { Router } from 'express';
import { pingDB } from '../config/db.js';
import { pingRedis } from '../lib/redis.js';
import { getQueueHealth } from '../queues/index.js';

const router = Router();

const withTimeout = (promise, ms = 2_000) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

let shuttingDown = false;
export const markShuttingDown = () => {
  shuttingDown = true;
};

/** Liveness: the process is up and the event loop responds. Never touches dependencies. */
router.get('/live', (_req, res) => res.json({ status: 'ok' }));

/**
 * Readiness: can this instance serve traffic? Load balancers stop routing here
 * when it fails, including during graceful shutdown.
 */
router.get('/ready', async (_req, res) => {
  if (shuttingDown) return res.status(503).json({ status: 'shutting_down' });

  const [db, redis, queue] = await Promise.allSettled([
    withTimeout(pingDB()),
    withTimeout(pingRedis()),
    withTimeout(getQueueHealth()),
  ]);
  const checks = {
    database: db.status === 'fulfilled' ? 'ok' : `error: ${db.reason.message}`,
    redis: redis.status === 'fulfilled' ? (redis.value === 'disabled' ? 'disabled' : 'ok') : `error: ${redis.reason.message}`,
    queue: queue.status === 'fulfilled' ? queue.value : `error: ${queue.reason.message}`,
  };
  const healthy = db.status === 'fulfilled' && redis.status === 'fulfilled';
  res.status(healthy ? 200 : 503).json({ status: healthy ? 'ok' : 'degraded', checks });
});

export default router;
