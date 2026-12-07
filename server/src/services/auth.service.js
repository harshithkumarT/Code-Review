import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { query, withTransaction } from '../config/db.js';
import { logger } from '../lib/logger.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { User } from '../models/user.model.js';
import { ApiError } from '../utils/apiError.js';
import { signAccessToken } from './token.service.js';
import { sendPasswordResetEmail, sendPasswordChangedEmail } from './email.service.js';

/**
 * Sessions: short-lived JWT access token + rotating opaque refresh token.
 *
 * Every refresh revokes the presented token and issues a new one in the same
 * "family". If a token that was already rotated is presented again, someone is
 * replaying a stolen token: the whole family is revoked, which logs out both the
 * attacker and the victim and forces a fresh login (OAuth 2.0 Security BCP,
 * section 4.14).
 *
 * Two tabs refreshing at the same instant would look like reuse, so a token
 * rotated within REUSE_GRACE_SECONDS is rejected without revoking the family.
 */

const REUSE_GRACE_SECONDS = 10;
const RESET_TOKEN_TTL_MINUTES = 30;

const refreshExpiry = () => new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000);

const publicUser = (u) => ({
  id: u.id,
  _id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  profileImage: u.profileImage,
  createdAt: u.createdAt,
});

const insertRefreshToken = async (db, { userId, familyId, userAgent, ip }) => {
  const token = randomToken(32);
  const expiresAt = refreshExpiry();
  const { rows } = await db.query(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, user_agent, ip)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, familyId, sha256(token), expiresAt, userAgent?.slice(0, 500) ?? null, ip ?? null]
  );
  return { id: rows[0].id, token, expiresAt };
};

/** Start a new session (new token family). */
export const createSession = async (user, meta = {}) => {
  const refresh = await insertRefreshToken({ query }, { userId: user.id, familyId: randomUUID(), ...meta });
  return {
    user: publicUser(user),
    accessToken: signAccessToken(user),
    refreshToken: refresh.token,
    refreshExpiresAt: refresh.expiresAt,
  };
};

export const register = async ({ name, email, password }, meta) => {
  const existing = await User.findOne({ email });
  if (existing) throw new ApiError(409, 'An account with this email already exists.');
  const user = await User.create({ name, email, password });
  return createSession(user, meta);
};

export const login = async ({ email, password }, meta) => {
  const user = await User.findOne({ email }, { selectPassword: true });
  // Compare even when the user does not exist so response time doesn't reveal which emails are registered.
  const ok = await User.verifyPassword(password, user?.password);
  if (!user || !ok) throw new ApiError(401, 'Invalid email or password.');
  return createSession(user, meta);
};

export const rotateRefreshToken = async (presented, meta = {}) => {
  if (!presented) throw new ApiError(401, 'No session.');
  const hash = sha256(presented);

  const outcome = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `SELECT id, user_id, family_id, expires_at, revoked_at, revoked_reason,
              revoked_at > NOW() - make_interval(secs => $2) AS within_grace
       FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
      [hash, REUSE_GRACE_SECONDS]
    );
    const current = rows[0];
    if (!current) return { error: 'unknown' };

    if (current.revoked_at) {
      if (current.revoked_reason === 'rotated' && !current.within_grace) {
        await db.query(
          `UPDATE refresh_tokens SET revoked_at = NOW(), revoked_reason = 'reuse_detected'
           WHERE family_id = $1 AND revoked_at IS NULL`,
          [current.family_id]
        );
        return { error: 'reuse', userId: current.user_id, familyId: current.family_id };
      }
      return { error: 'revoked' };
    }
    if (current.expires_at < new Date()) return { error: 'expired' };

    const next = await insertRefreshToken(db, { userId: current.user_id, familyId: current.family_id, ...meta });
    await db.query(
      `UPDATE refresh_tokens SET revoked_at = NOW(), revoked_reason = 'rotated', replaced_by = $2 WHERE id = $1`,
      [current.id, next.id]
    );
    return { userId: current.user_id, next };
  });

  if (outcome.error === 'reuse') {
    // A security event worth alerting on, not just a 401.
    logger.warn({ userId: outcome.userId, familyId: outcome.familyId, ip: meta.ip }, 'Refresh token reuse detected; session family revoked');
  }
  if (outcome.error) throw new ApiError(401, 'Session expired. Please sign in again.');

  const user = await User.findById(outcome.userId);
  if (!user) throw new ApiError(401, 'Session expired. Please sign in again.');

  return {
    user: publicUser(user),
    accessToken: signAccessToken(user),
    refreshToken: outcome.next.token,
    refreshExpiresAt: outcome.next.expiresAt,
  };
};

export const revokeRefreshToken = async (presented) => {
  if (!presented) return;
  await query(
    `UPDATE refresh_tokens SET revoked_at = NOW(), revoked_reason = 'logout'
     WHERE token_hash = $1 AND revoked_at IS NULL`,
    [sha256(presented)]
  );
};

/** Sign the user out everywhere: revoke refresh tokens and invalidate access tokens. */
export const revokeAllSessions = async (userId, reason = 'password_change', db = { query }) => {
  await db.query(
    `UPDATE refresh_tokens SET revoked_at = NOW(), revoked_reason = $2 WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId, reason]
  );
  await db.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [userId]);
};

/**
 * Always resolves the same way whether or not the email exists, so the endpoint
 * cannot be used to discover registered addresses.
 */
export const requestPasswordReset = async (email, { ip } = {}) => {
  const user = await User.findOne({ email });
  if (!user) {
    logger.info({ ip }, 'Password reset requested for unknown email');
    return;
  }

  const token = randomToken(32);
  await withTransaction(async (db) => {
    // Only the newest link works.
    await db.query(
      'UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL',
      [user.id]
    );
    await db.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, requested_ip)
       VALUES ($1, $2, NOW() + make_interval(mins => $3), $4)`,
      [user.id, sha256(token), RESET_TOKEN_TTL_MINUTES, ip ?? null]
    );
  });

  const resetUrl = `${env.APP_BASE_URL.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
  await sendPasswordResetEmail({ to: user.email, name: user.name, resetUrl, expiresInMinutes: RESET_TOKEN_TTL_MINUTES });
};

export const resetPassword = async (token, newPassword) => {
  const user = await withTransaction(async (db) => {
    const { rows } = await db.query(
      `SELECT prt.id, prt.user_id FROM password_reset_tokens prt
       WHERE prt.token_hash = $1 AND prt.used_at IS NULL AND prt.expires_at > NOW()
       FOR UPDATE`,
      [sha256(String(token))]
    );
    if (!rows[0]) return null;
    await db.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1', [rows[0].id]);
    await User.setPassword(rows[0].user_id, newPassword, db);
    await revokeAllSessions(rows[0].user_id, 'password_change', db);
    return User.findById(rows[0].user_id, {}, db);
  });

  if (!user) throw new ApiError(400, 'This reset link is invalid or has expired.');
  sendPasswordChangedEmail({ to: user.email, name: user.name }).catch(() => {});
};

export const changePassword = async (userId, currentPassword, newPassword, meta) => {
  const user = await User.findById(userId, { selectPassword: true });
  if (!user || !(await User.verifyPassword(currentPassword, user.password))) {
    throw new ApiError(400, 'Current password is incorrect.');
  }
  await withTransaction(async (db) => {
    await User.setPassword(userId, newPassword, db);
    await revokeAllSessions(userId, 'password_change', db);
  });
  sendPasswordChangedEmail({ to: user.email, name: user.name }).catch(() => {});
  // Keep the current device signed in with a fresh session.
  return createSession(await User.findById(userId), meta);
};
