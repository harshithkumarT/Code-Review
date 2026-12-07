import { User } from '../models/user.model.js';
import { verifyAccessToken } from '../services/token.service.js';
import { ApiError } from '../utils/apiError.js';

/**
 * Authenticate a request from its `Authorization: Bearer <access token>` header.
 *
 * The user is re-loaded on every request, which lets the token version check
 * revoke access tokens immediately after a password change, and means a deleted
 * user's still-unexpired token stops working at once.
 */
export const authenticateUser = async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return next(new ApiError(401, 'Authentication required.'));
  }

  let claims;
  try {
    claims = verifyAccessToken(token);
  } catch (err) {
    // Distinct code so the client knows to refresh rather than to log out.
    const code = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID';
    return next(new ApiError(401, 'Invalid or expired access token.', [], '', code));
  }

  try {
    const user = await User.findById(claims.sub);
    if (!user || user.tokenVersion !== claims.tv) {
      return next(new ApiError(401, 'Session is no longer valid.', [], '', 'TOKEN_REVOKED'));
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
};
