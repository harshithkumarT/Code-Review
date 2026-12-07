import 'dotenv/config';
import { z } from 'zod';

/**
 * Single source of truth for runtime configuration.
 *
 * The process refuses to boot with an invalid config instead of discovering a
 * missing secret on the first request that needs it. Nothing else in the
 * codebase should read process.env directly.
 */

const csv = z
  .string()
  .default('')
  .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean));

const optionalSecret = z
  .string()
  .optional()
  .transform((v) => (v && !/^your_/.test(v) ? v : undefined));

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    TRUST_PROXY: z.coerce.number().int().min(0).default(1),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
    DATABASE_SSL: z.enum(['auto', 'true', 'false']).default('auto'),

    REDIS_URL: z.string().optional(),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL: z.string().default('15m'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    /** 'lax' when API and SPA share a site; 'none' when they are on different sites (requires secure). */
    COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),

    /** 32-byte key (64 hex chars) for AES-256-GCM encryption of stored third-party tokens. */
    ENCRYPTION_KEY: z
      .string()
      .regex(/^[0-9a-f]{64}$/i, 'ENCRYPTION_KEY must be 64 hex characters (32 bytes)')
      .optional(),

    CLIENT_URL: csv,
    APP_BASE_URL: z.string().url().default('http://localhost:5173'),

    AI_PROVIDER: z.enum(['gemini', 'openai', 'mock']).default('gemini'),
    AI_FALLBACK_PROVIDER: z.enum(['gemini', 'openai', 'none']).default('openai'),
    AI_TIMEOUT_MS: z.coerce.number().int().positive().default(90_000),
    AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
    GEMINI_API_KEY: optionalSecret,
    GEMINI_MODEL: z.string().default('gemini-3.5-flash'),
    OPENAI_API_KEY: optionalSecret,
    OPENAI_MODEL: z.string().default('gpt-5.4-mini'),

    REVIEW_MAX_CODE_CHARS: z.coerce.number().int().positive().default(60_000),
    REVIEW_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(30),
    WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
    /** Apply migrations at startup (advisory-locked, safe with many replicas). Prefer a release step. */
    MIGRATE_ON_BOOT: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Run the BullMQ worker inside the API process (single-dyno deployments). */
    RUN_WORKER_IN_PROCESS: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),

    EMAIL_PROVIDER: z.enum(['sendgrid', 'console']).default('console'),
    SENDGRID_API_KEY: optionalSecret,
    EMAIL_FROM: z.string().default('no-reply@localhost'),

    GITHUB_API_URL: z.string().url().default('https://api.github.com'),
    GITHUB_MAX_FILES: z.coerce.number().int().positive().default(20),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.NODE_ENV !== 'production') return;
    const issue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (!cfg.REDIS_URL) issue('REDIS_URL', 'Redis is required in production (cache, queue, socket fan-out).');
    if (!cfg.ENCRYPTION_KEY) issue('ENCRYPTION_KEY', 'ENCRYPTION_KEY is required in production.');
    if (cfg.AI_PROVIDER === 'mock') issue('AI_PROVIDER', 'The mock provider is not allowed in production.');
    if (cfg.EMAIL_PROVIDER === 'sendgrid' && !cfg.SENDGRID_API_KEY) {
      issue('SENDGRID_API_KEY', 'SENDGRID_API_KEY is required when EMAIL_PROVIDER=sendgrid.');
    }
    if (cfg.COOKIE_SAMESITE === 'none' && cfg.COOKIE_SECURE === false) {
      issue('COOKIE_SECURE', 'SameSite=None cookies must be Secure.');
    }
  });

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // The logger depends on config, so this is the one place we write to stderr directly.
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

const raw = parsed.data;

export const env = Object.freeze({
  ...raw,
  isProd: raw.NODE_ENV === 'production',
  isTest: raw.NODE_ENV === 'test',
  cookieSecure: raw.COOKIE_SECURE ?? raw.NODE_ENV === 'production',
});

export default env;
