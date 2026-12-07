import { Router } from 'express';
import {
  registerUser,
  loginUser,
  refreshSession,
  logoutUser,
  logoutAll,
  getCurrentUser,
  forgotPassword,
  resetPassword,
} from '../controllers/auth.controller.js';
import { authenticateUser } from '../middleware/auth.middleware.js';
import { authLimiter, passwordResetLimiter, requireTrustedOrigin } from '../middleware/security.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from '../validation/auth.schemas.js';

const router = Router();

router.post('/register', authLimiter, validate({ body: registerSchema }), registerUser);
router.post('/login', authLimiter, validate({ body: loginSchema }), loginUser);

// Cookie-authenticated: only accept them from our own origins (CSRF defence).
router.post('/refresh', requireTrustedOrigin, refreshSession);
router.post('/logout', requireTrustedOrigin, logoutUser);
router.post('/logout-all', authenticateUser, logoutAll);

router.post('/forgot-password', passwordResetLimiter, validate({ body: forgotPasswordSchema }), forgotPassword);
router.post('/reset-password', authLimiter, validate({ body: resetPasswordSchema }), resetPassword);

router.get('/me', authenticateUser, getCurrentUser);

export default router;
