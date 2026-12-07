import { Emitter } from '@socket.io/redis-emitter';
import { createRedisConnection, isRedisEnabled } from '../lib/redis.js';
import { logger } from '../lib/logger.js';

/**
 * Publish real-time events from anywhere: an API request handler or the
 * separate worker process.
 *
 * - Inside the API process the Socket.io server is registered here and events
 *   go through it (and, via the Redis adapter, to every other API instance).
 * - Inside the worker process there is no Socket.io server, so events are
 *   written to Redis with the emitter and the API instances fan them out.
 */

let io = null;
let emitter = null;

export const registerSocketServer = (server) => {
  io = server;
};

export const getSocketServer = () => io;

const target = () => {
  if (io) return io;
  if (!isRedisEnabled()) return null;
  if (!emitter) emitter = new Emitter(createRedisConnection({ name: 'socket-emitter' }));
  return emitter;
};

export const rooms = {
  user: (id) => `user:${id}`,
  team: (id) => `team:${id}`,
};

export const publish = (room, event, payload) => {
  try {
    const t = target();
    if (!t) return;
    t.to(room).emit(event, { ...payload, at: new Date().toISOString() });
  } catch (err) {
    // Notifications are best-effort; never fail the operation that triggered them.
    logger.warn({ err: err.message, room, event }, 'Failed to publish realtime event');
  }
};

/** Shape sent to clients when a review changes state. Never includes code. */
export const reviewEvent = (review) => ({
  id: review.id,
  title: review.title,
  status: review.status,
  score: review.score,
  language: review.language,
  teamId: review.teamId ?? null,
  errorMessage: review.errorMessage ?? null,
});

export const publishReviewUpdate = (review) => {
  const payload = reviewEvent(review);
  publish(rooms.user(review.user), 'review:updated', payload);
  if (review.teamId) publish(rooms.team(review.teamId), 'team:review_updated', payload);
};
