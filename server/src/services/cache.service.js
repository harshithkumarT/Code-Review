import { getRedis } from '../lib/redis.js';
import { logger } from '../lib/logger.js';

/**
 * Response cache shared by every API instance.
 *
 * Invalidation uses namespace versioning instead of key scans: every cache key
 * embeds the namespace's current version, and invalidating a namespace is a
 * single INCR. Old entries are never read again and simply expire. This is O(1)
 * regardless of how many keys a user has, and correct across instances (the old
 * in-memory Map could only invalidate the instance that handled the write).
 *
 * Cache failures never fail a request: on any Redis error we fall through to
 * the database.
 */

const PREFIX = 'cache';
const VERSION_TTL_SECONDS = 7 * 24 * 3600;

// ---- in-process fallback for development / tests without Redis ----
const MAX_MEMORY_ENTRIES = 1_000;
const memory = new Map();
const memoryVersions = new Map();

const memoryGet = (key) => {
  const hit = memory.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    memory.delete(key);
    return null;
  }
  return hit.value;
};

const memorySet = (key, value, ttlSeconds) => {
  if (memory.size >= MAX_MEMORY_ENTRIES) memory.delete(memory.keys().next().value);
  memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
};

const versionKey = (ns) => `${PREFIX}:${ns}:v`;

const getVersion = async (ns) => {
  const redis = getRedis();
  if (!redis) return memoryVersions.get(ns) || 0;
  try {
    return Number(await redis.get(versionKey(ns))) || 0;
  } catch {
    return 0;
  }
};

export const cache = {
  /** Build a versioned key for a namespace such as `u:<userId>` or `t:<teamId>`. */
  async key(ns, suffix) {
    return `${PREFIX}:${ns}:${await getVersion(ns)}:${suffix}`;
  },

  async get(key) {
    const redis = getRedis();
    try {
      if (!redis) return memoryGet(key);
      const raw = await redis.get(key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      logger.warn({ err: err.message, key }, 'cache get failed');
      return null;
    }
  },

  async set(key, value, ttlSeconds) {
    const redis = getRedis();
    try {
      if (!redis) return memorySet(key, value, ttlSeconds);
      await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (err) {
      logger.warn({ err: err.message, key }, 'cache set failed');
    }
  },

  async invalidate(ns) {
    const redis = getRedis();
    try {
      if (!redis) {
        memoryVersions.set(ns, (memoryVersions.get(ns) || 0) + 1);
        return;
      }
      await redis.multi().incr(versionKey(ns)).expire(versionKey(ns), VERSION_TTL_SECONDS).exec();
    } catch (err) {
      logger.warn({ err: err.message, ns }, 'cache invalidate failed');
    }
  },
};

export const userNamespace = (userId) => `u:${userId}`;
export const teamNamespace = (teamId) => `t:${teamId}`;

export const invalidateUser = (userId) => cache.invalidate(userNamespace(userId));
export const invalidateTeam = (teamId) => cache.invalidate(teamNamespace(teamId));
