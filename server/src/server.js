import http from 'node:http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { pingDB, closeDB } from './config/db.js';
import { closeRedis, isRedisEnabled } from './lib/redis.js';
import { runMigrations } from './db/migrate.js';
import { closeQueues } from './queues/index.js';
import { initSocket } from './realtime/socket.js';
import { markShuttingDown } from './routes/health.routes.js';
import app from './app.js';

const SHUTDOWN_TIMEOUT_MS = 25_000;

const start = async () => {
  if (env.MIGRATE_ON_BOOT) await runMigrations();
  await pingDB();

  const server = http.createServer(app);
  // Must exceed the load balancer's idle timeout, or the LB reuses sockets we closed (sporadic 502s).
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const io = initSocket(server);

  let workers = null;
  if (env.RUN_WORKER_IN_PROCESS && isRedisEnabled()) {
    const { startWorkers } = await import('./workers/index.js');
    workers = await startWorkers();
  }

  server.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV, redis: isRedisEnabled(), inProcessWorker: Boolean(workers) }, 'API listening');
  });

  let stopping = false;
  const shutdown = async (signal, code = 0) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Shutting down gracefully');
    markShuttingDown(); // readiness now fails, so the LB drains this instance

    const force = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();

    try {
      io.close(); // disconnects sockets; clients reconnect to another instance
      await new Promise((resolve) => server.close(resolve)); // finish in-flight requests
      if (workers) await workers.close(); // let running jobs finish
      await closeQueues();
      await closeRedis();
      await closeDB();
      logger.info('Shutdown complete');
      process.exit(code);
    } catch (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => logger.error({ err: reason }, 'Unhandled promise rejection'));
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught exception');
    shutdown('uncaughtException', 1);
  });
};

start().catch((err) => {
  logger.fatal({ err }, 'Failed to start API');
  process.exit(1);
});
