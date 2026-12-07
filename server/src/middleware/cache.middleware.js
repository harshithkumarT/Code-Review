import { cache, userNamespace } from '../services/cache.service.js';

/**
 * Per-user GET response cache backed by the shared cache service.
 * Must run after `authenticateUser`. Writes invalidate via `invalidateUser()`.
 */
export const cacheMiddleware = (ttlSeconds = 60) => async (req, res, next) => {
  if (req.method !== 'GET' || !req.user) return next();

  const key = await cache.key(userNamespace(req.user.id), req.originalUrl);
  const hit = await cache.get(key);
  if (hit) {
    res.setHeader('X-Cache', 'HIT');
    return res.status(200).json(hit);
  }

  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      // Fire-and-forget: a slow cache write must not delay the response.
      cache.set(key, body, ttlSeconds);
    }
    res.setHeader('X-Cache', 'MISS');
    return originalJson(body);
  };
  next();
};
