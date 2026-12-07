import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { env } from '../config/env.js';
import { getRedis } from '../lib/redis.js';
import { ApiError } from '../utils/apiError.js';

// ---- CORS ----

const LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * Explicit allow-list. The old policy returned `true` on every branch, so any
 * website could make credentialed requests to the API.
 */
export const isAllowedOrigin = (origin) => {
  if (env.CLIENT_URL.includes(origin)) return true;
  return !env.isProd && LOCALHOST.test(origin);
};

export const corsOrigin = (origin, cb) => {
  // No Origin header: same-origin, server-to-server, curl, health checks.
  if (!origin) return cb(null, true);
  return cb(null, isAllowedOrigin(origin));
};

/**
 * Cookie-authenticated endpoints (refresh, logout) must come from our own
 * frontend. Together with SameSite cookies this closes CSRF on those routes.
 */
export const requireTrustedOrigin = (req, _res, next) => {
  const origin = req.get('origin');
  if (origin && !isAllowedOrigin(origin)) return next(new ApiError(403, 'Origin not allowed.'));
  next();
};

// ---- Rate limiting ----

/**
 * Limits are stored in Redis when available so they hold across every API
 * instance; with an in-memory store each instance would allow N requests,
 * multiplying the effective limit by the instance count.
 */
const store = (prefix) => {
  const redis = getRedis();
  if (!redis) return undefined;
  return new RedisStore({ prefix: `rl:${prefix}:`, sendCommand: (...args) => redis.call(...args) });
};

const limiter = ({ name, windowMs, limit, message, keyByUser = false }) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store: store(name),
    skip: () => env.isTest,
    keyGenerator: (req) => (keyByUser && req.user ? `u:${req.user.id}` : ipKeyGenerator(req.ip)),
    handler: (_req, _res, next) => next(new ApiError(429, message, [], '', 'RATE_LIMITED')),
  });

export const apiLimiter = limiter({
  name: 'api',
  windowMs: 15 * 60 * 1000,
  limit: 600,
  message: 'Too many requests. Please slow down.',
});

export const authLimiter = limiter({
  name: 'auth',
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: 'Too many authentication attempts. Please try again in 15 minutes.',
});

export const passwordResetLimiter = limiter({
  name: 'pwreset',
  windowMs: 60 * 60 * 1000,
  limit: 5,
  message: 'Too many password reset requests. Please try again later.',
});

/** AI calls cost money: limit per user, not per IP. Must run after authenticateUser. */
export const reviewLimiter = limiter({
  name: 'review',
  windowMs: 60 * 60 * 1000,
  limit: env.REVIEW_RATE_LIMIT_PER_HOUR,
  keyByUser: true,
  message: `Review limit reached (${env.REVIEW_RATE_LIMIT_PER_HOUR} per hour). Please try again later.`,
});
