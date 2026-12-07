import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/**
 * Redis connections.
 *
 * - `getRedis()` returns the shared command connection (cache, rate limits).
 * - `createRedisConnection()` returns a dedicated connection; BullMQ workers
 *   and pub/sub subscribers block, so they must not share the command client.
 *
 * Redis is mandatory in production (enforced in config/env.js). In development
 * and tests it is optional; callers fall back to in-process implementations
 * when `isRedisEnabled()` is false.
 */

const connections = new Set();
let shared;

export const isRedisEnabled = () => Boolean(env.REDIS_URL);

export const createRedisConnection = ({ name = 'default', forBullMQ = false } = {}) => {
  if (!isRedisEnabled()) throw new Error('REDIS_URL is not configured');
  const conn = new Redis(env.REDIS_URL, {
    connectionName: `code-review:${name}`,
    // BullMQ requires this to be null on blocking connections.
    maxRetriesPerRequest: forBullMQ ? null : 3,
    enableReadyCheck: true,
    retryStrategy: (times) => Math.min(times * 200, 5_000),
  });
  conn.on('error', (err) => logger.warn({ err: err.message, name }, 'Redis connection error'));
  connections.add(conn);
  return conn;
};

export const getRedis = () => {
  if (!isRedisEnabled()) return null;
  if (!shared) shared = createRedisConnection({ name: 'shared' });
  return shared;
};

export const pingRedis = async () => {
  const r = getRedis();
  if (!r) return 'disabled';
  return r.ping();
};

export const closeRedis = async () => {
  await Promise.allSettled([...connections].map((c) => c.quit()));
  connections.clear();
  shared = undefined;
};
