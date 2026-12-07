import { z } from 'zod';

const email = z.string().trim().toLowerCase().email('A valid email is required.').max(255);

/** 8+ chars with at least one letter and one digit. Max 72: bcrypt ignores bytes beyond that. */
export const password = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(72, 'Password must be at most 72 characters.')
  .regex(/[A-Za-z]/, 'Password must contain a letter.')
  .regex(/\d/, 'Password must contain a number.');

export const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required.').max(100),
  email,
  password,
});

// No strength rules on login: existing accounts may predate them.
export const loginSchema = z.object({ email, password: z.string().min(1, 'Password is required.').max(200) });

export const forgotPasswordSchema = z.object({ email });

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
  newPassword: password,
});
