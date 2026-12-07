import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createRedisConnection, isRedisEnabled } from '../lib/redis.js';
import { logger } from '../lib/logger.js';
import { corsOrigin } from '../middleware/security.middleware.js';
import { verifyAccessToken } from '../services/token.service.js';
import { User } from '../models/user.model.js';
import { Team } from '../models/team.model.js';
import { registerSocketServer, rooms } from './publisher.js';

/**
 * Socket.io server.
 *
 * Clients authenticate with their short-lived access token in the handshake.
 * Each socket joins its user room and the rooms of its teams; the server never
 * trusts a client-supplied room name. With Redis, the adapter makes an emit on
 * any instance reach sockets connected to every other instance.
 */
export const initSocket = (httpServer) => {
  const io = new Server(httpServer, {
    cors: { origin: corsOrigin, credentials: true },
    // Reconnecting clients get missed events replayed for up to 2 minutes.
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60 * 1000 },
  });

  if (isRedisEnabled()) {
    io.adapter(
      createAdapter(createRedisConnection({ name: 'socket-pub' }), createRedisConnection({ name: 'socket-sub' }))
    );
  }

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('unauthorized'));
      const claims = verifyAccessToken(token);
      const user = await User.findById(claims.sub);
      if (!user || user.tokenVersion !== claims.tv) return next(new Error('unauthorized'));
      socket.data.userId = user.id;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    const { userId } = socket.data;
    socket.join(rooms.user(userId));
    try {
      const teamIds = await Team.idsForUser(userId);
      teamIds.forEach((id) => socket.join(rooms.team(id)));
    } catch (err) {
      logger.warn({ err: err.message, userId }, 'Failed to join team rooms');
    }
    logger.debug({ userId, socketId: socket.id }, 'Socket connected');
  });

  registerSocketServer(io);
  return io;
};
