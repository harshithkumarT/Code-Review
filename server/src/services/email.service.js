import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

/**
 * Transactional email. SendGrid in production; in development the message is
 * logged so flows like password reset can be exercised without an account.
 */

let sendgrid;

const transports = {
  async sendgrid(message) {
    if (!sendgrid) {
      sendgrid = (await import('@sendgrid/mail')).default;
      sendgrid.setApiKey(env.SENDGRID_API_KEY);
    }
    await sendgrid.send({ ...message, from: env.EMAIL_FROM });
  },
  async console(message) {
    logger.info({ to: message.to, subject: message.subject, text: message.text }, 'Email (console transport)');
  },
};

export const sendEmail = async (message) => {
  try {
    await transports[env.EMAIL_PROVIDER](message);
  } catch (err) {
    // SendGrid errors carry the useful detail in response.body.
    logger.error({ err: err.message, detail: err.response?.body, to: message.to }, 'Email delivery failed');
    throw err;
  }
};

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const sendPasswordResetEmail = ({ to, name, resetUrl, expiresInMinutes }) =>
  sendEmail({
    to,
    subject: 'Reset your password',
    text: [
      `Hi ${name},`,
      '',
      'We received a request to reset your password. Open the link below to choose a new one:',
      resetUrl,
      '',
      `The link expires in ${expiresInMinutes} minutes and can be used once.`,
      "If you didn't request this, you can ignore this email; your password will not change.",
    ].join('\n'),
    html: `
      <p>Hi ${escapeHtml(name)},</p>
      <p>We received a request to reset your password.</p>
      <p><a href="${escapeHtml(resetUrl)}" style="display:inline-block;padding:10px 18px;background:#4f46e5;color:#fff;border-radius:6px;text-decoration:none">Reset password</a></p>
      <p>The link expires in ${expiresInMinutes} minutes and can be used once.</p>
      <p style="color:#64748b">If you didn't request this, you can ignore this email; your password will not change.</p>`,
  });

export const sendPasswordChangedEmail = ({ to, name }) =>
  sendEmail({
    to,
    subject: 'Your password was changed',
    text: `Hi ${name},\n\nYour password was just changed and all other sessions were signed out. If this wasn't you, reset your password immediately.`,
    html: `<p>Hi ${escapeHtml(name)},</p><p>Your password was just changed and all other sessions were signed out. If this wasn't you, reset your password immediately.</p>`,
  });
