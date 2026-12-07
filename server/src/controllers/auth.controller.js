import { env } from '../config/env.js';
import * as auth from '../services/auth.service.js';
import { ApiResponse } from '../utils/apiResponse.js';

/**
 * The refresh token lives only in an httpOnly cookie scoped to /api/auth, so
 * page JavaScript (and therefore XSS) can never read it, and it is not sent on
 * any other API request. The short-lived access token is returned in the body
 * and held in memory by the SPA.
 */
export const REFRESH_COOKIE = 'rt';

const cookieOptions = () => ({
  httpOnly: true,
  secure: env.cookieSecure,
  sameSite: env.COOKIE_SAMESITE,
  path: '/api/auth',
});

const meta = (req) => ({ userAgent: req.get('user-agent'), ip: req.ip });

const sendSession = (res, status, session, message) => {
  res.cookie(REFRESH_COOKIE, session.refreshToken, { ...cookieOptions(), expires: session.refreshExpiresAt });
  res
    .status(status)
    .json(new ApiResponse(status, { user: session.user, accessToken: session.accessToken }, message));
};

/** @route POST /api/auth/register */
export const registerUser = async (req, res) =>
  sendSession(res, 201, await auth.register(req.valid.body, meta(req)), 'Account created.');

/** @route POST /api/auth/login */
export const loginUser = async (req, res) =>
  sendSession(res, 200, await auth.login(req.valid.body, meta(req)), 'Signed in.');

/** @route POST /api/auth/refresh (rotates the refresh cookie and returns a new access token) */
export const refreshSession = async (req, res) => {
  try {
    const session = await auth.rotateRefreshToken(req.cookies?.[REFRESH_COOKIE], meta(req));
    sendSession(res, 200, session, 'Session refreshed.');
  } catch (err) {
    res.clearCookie(REFRESH_COOKIE, cookieOptions());
    throw err;
  }
};

/** @route POST /api/auth/logout */
export const logoutUser = async (req, res) => {
  await auth.revokeRefreshToken(req.cookies?.[REFRESH_COOKIE]);
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.json(new ApiResponse(200, null, 'Signed out.'));
};

/** @route POST /api/auth/logout-all (revoke every session on every device) */
export const logoutAll = async (req, res) => {
  await auth.revokeAllSessions(req.user.id, 'logout');
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.json(new ApiResponse(200, null, 'Signed out of all devices.'));
};

/** @route GET /api/auth/me */
export const getCurrentUser = async (req, res) => {
  const { tokenVersion: _tv, ...user } = req.user;
  res.json(new ApiResponse(200, { user }, 'Current user.'));
};

/** @route POST /api/auth/forgot-password (always 202, whether or not the email exists) */
export const forgotPassword = async (req, res) => {
  await auth.requestPasswordReset(req.valid.body.email, { ip: req.ip }).catch((err) => {
    // Delivery failures are logged in the email service; the response must not differ.
    req.log?.error({ err: err.message }, 'Password reset request failed');
  });
  res
    .status(202)
    .json(new ApiResponse(202, null, 'If an account exists for that email, a reset link has been sent.'));
};

/** @route POST /api/auth/reset-password */
export const resetPassword = async (req, res) => {
  await auth.resetPassword(req.valid.body.token, req.valid.body.password);
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.json(new ApiResponse(200, null, 'Password updated. Please sign in with your new password.'));
};

/** @route PUT /api/users/change-password (signs out other devices, keeps this one signed in) */
export const changePassword = async (req, res) => {
  const session = await auth.changePassword(
    req.user.id,
    req.valid.body.currentPassword,
    req.valid.body.newPassword,
    meta(req)
  );
  sendSession(res, 200, session, 'Password changed. Other devices have been signed out.');
};
