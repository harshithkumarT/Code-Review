import express, { Router } from 'express';
import { authenticateUser } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { listRepositories, connect, disconnect, webhook, connectSchema } from '../controllers/github.controller.js';
import { idParamSchema } from '../validation/review.schemas.js';

/** Authenticated management endpoints, mounted under /api/integrations/github. */
export const githubRouter = Router();
githubRouter.use(authenticateUser);
githubRouter.get('/repositories', listRepositories);
githubRouter.post('/repositories', validate({ body: connectSchema }), connect);
githubRouter.delete('/repositories/:id', validate({ params: idParamSchema }), disconnect);

/**
 * Webhook receiver. Mounted in app.js *before* express.json() because the HMAC
 * signature must be checked against the raw request bytes.
 */
export const githubWebhookRouter = Router();
githubWebhookRouter.post('/', express.raw({ type: 'application/json', limit: '5mb' }), webhook);
