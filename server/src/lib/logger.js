import pino from 'pino';
import { env } from '../config/env.js';

/**
 * Structured JSON logger. Pretty-printed in development; newline-delimited JSON
 * everywhere else for the log pipeline. Secrets are redacted at the serializer
 * level so a careless `logger.info({ req })` cannot leak them.
 */
export const logger = pino({
  level: env.isTest ? 'silent' : env.LOG_LEVEL,
  base: { service: process.env.SERVICE_NAME || 'code-review-api' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-hub-signature-256"]',
      'res.headers["set-cookie"]',
      '*.password',
      '*.token',
      '*.refreshToken',
      '*.accessToken',
    ],
    censor: '[REDACTED]',
  },
  transport:
    env.NODE_ENV === 'development'
      ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss' } }
      : undefined,
});

export default logger;
