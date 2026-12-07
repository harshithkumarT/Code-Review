import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { pingDB, closeDB } from './config/db.js';
import { closeRedis, isRedisEnabled } from './lib/redis.js';
import { runMigrations } from './db/migrate.js';
import { closeQueues } from './queues/index.js';
import { startWorkers } from './workers/index.js';

/**
 * Background worker process: consumes the review and GitHub queues. Scale it
 * independently of the API (AI calls are slow and I/O-bound; API pods are not).
 */
const start = async () => {
  if (!isRedisEnabled()) {
    logger.fatal('The worker requires REDIS_URL.');
    process.exit(1);
  }
  if (env.MIGRATE_ON_BOOT) await runMigrations();
  await pingDB();

  const workers = await startWorkers();

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Worker shutting down; waiting for running jobs');
    const force = setTimeout(() => process.exit(1), 60_000);
    force.unref();
    await workers.close();
    await closeQueues();
    await closeRedis();
    await closeDB();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => logger.error({ err: reason }, 'Unhandled promise rejection'));
};

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start worker');
  process.exit(1);
});
