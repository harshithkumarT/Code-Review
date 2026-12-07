import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { encryptSecret, decryptSecret, hmacSha256Hex, randomToken, safeEqual } from '../lib/crypto.js';
import { GithubRepository, WebhookDelivery } from '../models/github.model.js';
import { Team } from '../models/team.model.js';
import { enqueueGithubPr } from '../queues/index.js';
import { ApiError } from '../utils/apiError.js';

/**
 * GitHub pull-request reviews.
 *
 * Connecting a repository stores an access token (fine-grained PAT with
 * "Pull requests: read & write" and "Contents: read") and generates a webhook
 * secret, both encrypted at rest. The user adds the webhook in GitHub with the
 * returned URL and secret. On `pull_request` events we verify the HMAC
 * signature, de-duplicate the delivery, and queue a review; the worker fetches
 * the diff, reviews it and posts the result back on the PR.
 */

export const REVIEWABLE_ACTIONS = new Set(['opened', 'synchronize', 'reopened', 'ready_for_review']);

export class GithubApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GithubApiError';
    this.status = status;
    this.retryable = status === 429 || status >= 500 || status === undefined;
  }
}

/** Minimal GitHub REST client: timeout, JSON, typed errors. */
export const githubRequest = async (token, path, { method = 'GET', body } = {}) => {
  const res = await fetch(`${env.GITHUB_API_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'code-review-bot',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  }).catch((err) => {
    throw new GithubApiError(`GitHub request failed: ${err.message}`, undefined);
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    // A 403 with no remaining quota is a rate limit, so it is retryable.
    const status = res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0' ? 429 : res.status;
    throw new GithubApiError(`GitHub ${method} ${path} -> ${res.status}: ${detail.slice(0, 300)}`, status);
  }
  return res.status === 204 ? null : res.json();
};

const FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export const connectRepository = async (userId, { fullName, accessToken, teamId }) => {
  if (!FULL_NAME.test(fullName)) throw new ApiError(400, 'Repository must be in "owner/name" form.');
  if (teamId && !(await Team.isMember(teamId, userId))) throw new ApiError(403, 'You are not a member of that team.');

  // Prove the token can see the repository before storing anything.
  let repo;
  try {
    repo = await githubRequest(accessToken, `/repos/${fullName}`);
  } catch (err) {
    if (err.status === 401) throw new ApiError(400, 'GitHub rejected the access token.');
    if (err.status === 404) throw new ApiError(400, 'Repository not found or not accessible with this token.');
    throw new ApiError(502, 'Could not reach GitHub. Please try again.');
  }

  const webhookSecret = randomToken(32);
  const created = await GithubRepository.create({
    fullName: repo.full_name,
    ownerUserId: userId,
    teamId: teamId ?? null,
    webhookSecretEnc: encryptSecret(webhookSecret),
    accessTokenEnc: encryptSecret(accessToken),
  }).catch((err) => {
    if (err.code === '23505') throw new ApiError(409, 'This repository is already connected.');
    throw err;
  });

  return {
    repository: created,
    // Shown exactly once; only the encrypted form is stored.
    webhook: {
      url: `${env.APP_BASE_URL.replace(/\/$/, '')}/api/integrations/github/webhook`,
      secret: webhookSecret,
      contentType: 'application/json',
      events: ['pull_request'],
    },
  };
};

/**
 * Handle a webhook delivery. `rawBody` must be the exact bytes GitHub sent:
 * the signature is computed over them, and re-serialised JSON would not match.
 * Returns `{ status, detail }` for the HTTP response.
 */
export const handleWebhook = async ({ rawBody, signature, event, deliveryId }) => {
  if (!rawBody?.length || !signature || !event || !deliveryId) {
    throw new ApiError(400, 'Missing webhook headers or body.');
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new ApiError(400, 'Webhook body is not valid JSON.');
  }

  // The secret is per repository, so look the repository up first. Nothing is
  // acted on until the signature has been verified.
  const repo = payload.repository?.full_name
    ? await GithubRepository.findByFullNameWithSecrets(payload.repository.full_name)
    : null;
  if (!repo || !repo.active) throw new ApiError(404, 'Repository is not connected.');

  const expected = `sha256=${hmacSha256Hex(decryptSecret(repo.webhookSecretEnc), rawBody)}`;
  if (!safeEqual(expected, signature)) {
    logger.warn({ deliveryId, repo: repo.fullName }, 'GitHub webhook signature mismatch');
    throw new ApiError(401, 'Invalid signature.');
  }

  const fresh = await WebhookDelivery.record({ deliveryId, repositoryId: repo.id, event, action: payload.action });
  if (!fresh) return { status: 'duplicate' };

  if (event === 'ping') {
    await WebhookDelivery.setStatus(deliveryId, 'completed', 'ping');
    return { status: 'pong' };
  }

  const pr = payload.pull_request;
  if (event !== 'pull_request' || !pr || !REVIEWABLE_ACTIONS.has(payload.action) || pr.draft) {
    await WebhookDelivery.setStatus(deliveryId, 'ignored', `${event}:${payload.action ?? ''}${pr?.draft ? ':draft' : ''}`);
    return { status: 'ignored' };
  }

  await enqueueGithubPr({
    deliveryId,
    repositoryId: repo.id,
    prNumber: pr.number,
    prTitle: String(pr.title ?? '').slice(0, 150),
    prUrl: pr.html_url,
    headSha: pr.head?.sha,
  });
  await WebhookDelivery.setStatus(deliveryId, 'queued');
  return { status: 'queued' };
};

export const getRepositoryToken = (repo) => decryptSecret(repo.accessTokenEnc);
