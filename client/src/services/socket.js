import { io } from 'socket.io-client';
import { getAccessToken } from './api';

/**
 * Socket.io origin. Explicit VITE_SOCKET_URL wins; otherwise the API origin
 * (VITE_API_URL without its /api suffix); otherwise same-origin, where the Vite
 * dev proxy / nginx forward /socket.io with WebSocket upgrades.
 */
const resolveSocketUrl = () => {
  const explicit = import.meta.env.VITE_SOCKET_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const api = import.meta.env.VITE_API_URL?.trim();
  if (api) return api.replace(/\/+$/, '').replace(/\/api$/, '');
  return window.location.origin;
};

export const SOCKET_URL = resolveSocketUrl();

/** Server -> client events the app listens to. */
export const SOCKET_EVENTS = Object.freeze({
  REVIEW_UPDATED: 'review:updated',
  TEAM_REVIEW_UPDATED: 'team:review_updated',
  COMMENT_ADDED: 'review:comment_added',
  TEAM_ADDED: 'team:added',
  TEAM_REMOVED: 'team:removed',
  TEAM_MEMBERS_CHANGED: 'team:members_changed',
  TEAM_DELETED: 'team:deleted',
});

/**
 * Create a (not yet connected) socket. `auth` is a callback so every connection
 * attempt, including automatic reconnects, presents the current in-memory access
 * token rather than the one that existed when the socket was created.
 */
export const createSocket = () =>
  io(SOCKET_URL, {
    path: '/socket.io',
    autoConnect: false,
    withCredentials: true,
    // WebSocket first: works across load-balanced instances without sticky
    // sessions. Fall back to long-polling where upgrades are blocked.
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
    reconnectionDelay: 1_000,
    reconnectionDelayMax: 15_000,
    randomizationFactor: 0.5,
    auth: (cb) => cb({ token: getAccessToken() }),
  });
