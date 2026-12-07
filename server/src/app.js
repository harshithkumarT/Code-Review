import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import apiRoutes from './routes/index.js';
import healthRoutes from './routes/health.routes.js';
import { githubWebhookRouter } from './routes/github.routes.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { apiLimiter, corsOrigin } from './middleware/security.middleware.js';
import { QUEUES, registerInlineHandler } from './queues/index.js';
import { processReviewJob } from './workers/review.processor.js';
import { processGithubPrJob } from './workers/github.processor.js';

// Used only when Redis is not configured (local dev / tests): jobs run in-process.
registerInlineHandler(QUEUES.REVIEW, processReviewJob);
registerInlineHandler(QUEUES.GITHUB, processGithubPrJob);

const REQUEST_ID = /^[\w-]{1,100}$/;

const app = express();

app.disable('x-powered-by');
// Behind Render/nginx: needed for correct req.ip (rate limits) and secure cookies.
app.set('trust proxy', env.TRUST_PROXY);

app.use(
  pinoHttp({
    logger,
    genReqId: (req, res) => {
      const incoming = req.headers['x-request-id'];
      const id = typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    autoLogging: { ignore: (req) => req.url.startsWith('/health') },
    customLogLevel: (_req, res, err) =>
      err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    serializers: {
      req: (req) => ({ id: req.id, method: req.method, url: req.url }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  })
);

// Security headers must be registered before routes to apply to them. (They
// were previously added in server.js after the routes, so they never ran.)
app.use(helmet());
app.use(
  cors({
    origin: corsOrigin,
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Location', 'RateLimit', 'RateLimit-Policy', 'Retry-After'],
    maxAge: 600,
  })
);
app.use(compression());

app.use('/health', healthRoutes);
app.get('/', (_req, res) => res.json({ status: 'ok', service: 'code-review-api' }));

// Raw body for signature verification: must precede express.json().
app.use('/api/integrations/github/webhook', githubWebhookRouter);

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// Kept for existing uptime monitors; new checks should use /health/ready.
app.get('/api/health', (_req, res) => res.json({ status: 'success' }));
app.use('/api', apiLimiter, apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
