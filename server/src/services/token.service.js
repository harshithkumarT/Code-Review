import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

/**
 * Short-lived access tokens (default 15 minutes). They are kept in memory by the
 * SPA, never in localStorage, and sent as a Bearer header. Long-lived sessions
 * come from the rotating refresh token in an httpOnly cookie (auth.service.js).
 *
 * `tv` (token version) lets the server revoke every outstanding access token for
 * a user at once (password change/reset) without a denylist.
 */

const ISSUER = 'code-review-api';
const AUDIENCE = 'code-review-web';

export const signAccessToken = (user) =>
  jwt.sign({ sub: user.id, tv: user.tokenVersion ?? 0, role: user.role }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_ACCESS_TTL,
    issuer: ISSUER,
    audience: AUDIENCE,
  });

/** Throws on an invalid, expired or wrongly-signed token. */
export const verifyAccessToken = (token) =>
  jwt.verify(token, env.JWT_ACCESS_SECRET, {
    algorithms: ['HS256'],
    issuer: ISSUER,
    audience: AUDIENCE,
  });
