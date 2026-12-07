/** react-hook-form rules mirroring the server password policy (validation/auth.schemas.js). */
export const passwordRules = {
  required: 'Password is required',
  minLength: { value: 8, message: 'Password must be at least 8 characters' },
  maxLength: { value: 72, message: 'Password must be at most 72 characters' },
  validate: {
    letter: (v) => /[A-Za-z]/.test(v) || 'Password must contain a letter',
    digit: (v) => /\d/.test(v) || 'Password must contain a number',
  },
};

export const PASSWORD_HINT = '8-72 characters, with at least one letter and one number.';
