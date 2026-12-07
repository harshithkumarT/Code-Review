import { UnrecoverableError } from 'bullmq';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { CodeReview } from '../models/review.model.js';
import { GithubRepository, WebhookDelivery } from '../models/github.model.js';
import { generateCodeReview } from '../services/ai.service.js';
import { githubRequest, getRepositoryToken, GithubApiError } from '../services/github.service.js';
import { invalidateReviewCaches } from '../services/review.service.js';
import { publishReviewUpdate } from '../realtime/publisher.js';
import { languageForFilename } from '../middleware/upload.middleware.js';

const MAX_PATCH_CHARS = 20_000;
const FILE_CONCURRENCY = 3;
const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };

/** Run `fn` over `items` with at most `limit` in flight. */
const mapLimit = async (items, limit, fn) => {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
};

const listReviewableFiles = async (token, fullName, prNumber) => {
  const files = [];
  for (let page = 1; page <= 10; page += 1) {
    const batch = await githubRequest(token, `/repos/${fullName}/pulls/${prNumber}/files?per_page=100&page=${page}`);
    files.push(...batch);
    if (batch.length < 100) break;
  }
  const reviewable = files.filter((f) => f.status !== 'removed' && f.patch && languageForFilename(f.filename));
  return { total: files.length, reviewable: reviewable.slice(0, env.GITHUB_MAX_FILES), skipped: reviewable.length > env.GITHUB_MAX_FILES };
};

const renderComment = ({ score, fileResults, skippedFiles, failedFiles, reviewUrl }) => {
  const findings = fileResults
    .flatMap(({ filename, review }) => [
      ...review.bugs.map((b) => ({ filename, kind: 'Bug', severity: b.severity, line: b.line, text: b.issue, fix: b.suggestion })),
      ...review.securityIssues.map((s) => ({ filename, kind: s.type, severity: s.severity, line: 0, text: s.issue, fix: s.mitigation })),
    ])
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    .slice(0, 25);

  const lines = [
    `## 🤖 AI Code Review — score **${score}/100**`,
    '',
    findings.length ? '| Severity | Type | Location | Finding |' : '_No bugs or security issues found in the changed lines._',
    findings.length ? '|---|---|---|---|' : '',
    ...findings.map(
      (f) =>
        `| ${f.severity} | ${f.kind} | \`${f.filename}${f.line ? `:${f.line}` : ''}\` | ${f.text.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`
    ),
    '',
    '<details><summary>Per-file summary</summary>',
    '',
    ...fileResults.map(({ filename, review }) => `- \`${filename}\` (${review.score}/100): ${review.summary.split('\n')[0].slice(0, 300)}`),
    '',
    '</details>',
  ];
  if (skippedFiles) lines.push('', `_Only the first ${env.GITHUB_MAX_FILES} reviewable files were analysed._`);
  if (failedFiles.length) lines.push('', `_Could not analyse: ${failedFiles.map((f) => `\`${f}\``).join(', ')}._`);
  if (reviewUrl) lines.push('', `[Open full review](${reviewUrl})`);
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
};

/**
 * Review a pull request: fetch the changed files, review each diff, record an
 * aggregated review in the owner's history (and team board), and post one
 * summary review on the PR.
 */
export const processGithubPrJob = async (data, { attemptsMade = 0, attempts = 1 } = {}) => {
  const { deliveryId, repositoryId, prNumber, prTitle, prUrl, headSha } = data;
  const repo = await GithubRepository.findByIdWithSecrets(repositoryId);
  if (!repo?.active) {
    await WebhookDelivery.setStatus(deliveryId, 'ignored', 'repository disconnected');
    return { skipped: true };
  }

  const token = getRepositoryToken(repo);
  const log = logger.child({ deliveryId, repo: repo.fullName, prNumber });

  try {
    const { total, reviewable, skipped } = await listReviewableFiles(token, repo.fullName, prNumber);
    if (reviewable.length === 0) {
      await WebhookDelivery.setStatus(deliveryId, 'ignored', `no reviewable files (${total} changed)`);
      return { skipped: true };
    }

    // One review row per delivery; the idempotency key makes a retried job reuse it.
    const { review: row } = await CodeReview.createQueued({
      userId: repo.ownerUserId,
      teamId: repo.teamId,
      title: `PR #${prNumber}: ${prTitle}`.slice(0, 200),
      language: languageForFilename(reviewable[0].filename),
      code: reviewable.map((f) => `--- ${f.filename}\n${f.patch}`).join('\n\n').slice(0, env.REVIEW_MAX_CODE_CHARS),
      source: 'github',
      sourceMetadata: { repository: repo.fullName, prNumber, prUrl, headSha, files: reviewable.map((f) => f.filename) },
      idempotencyKey: `gh-${deliveryId}`.slice(0, 100),
    });
    if (row.status === 'completed') return { skipped: true };
    publishReviewUpdate((await CodeReview.markProcessing(row.id)) ?? row);

    const failedFiles = [];
    const results = await mapLimit(reviewable, FILE_CONCURRENCY, async (file) => {
      try {
        const res = await generateCodeReview(file.patch.slice(0, MAX_PATCH_CHARS), languageForFilename(file.filename), {
          mode: 'diff',
          filename: file.filename,
        });
        return { filename: file.filename, ...res };
      } catch (err) {
        log.warn({ file: file.filename, err: err.message }, 'File review failed');
        failedFiles.push(file.filename);
        return null;
      }
    });
    const fileResults = results.filter(Boolean);
    if (fileResults.length === 0) throw new Error('Every file review failed');

    // Weighted by diff size so a one-line config change doesn't dominate.
    const weights = fileResults.map((r) => Math.max(1, reviewable.find((f) => f.filename === r.filename).changes));
    const score = Math.round(fileResults.reduce((s, r, i) => s + r.review.score * weights[i], 0) / weights.reduce((a, b) => a + b, 0));
    const prefix = (filename, list, key) => list.map((x) => ({ ...x, [key]: `${filename}: ${x[key]}` }));

    const completed = await CodeReview.markCompleted(row.id, {
      review: {
        summary: fileResults.map((r) => `**${r.filename}** — ${r.review.summary}`).join('\n\n'),
        score,
        bugs: fileResults.flatMap((r) => prefix(r.filename, r.review.bugs, 'issue')),
        securityIssues: fileResults.flatMap((r) => prefix(r.filename, r.review.securityIssues, 'issue')),
        optimizations: fileResults.flatMap((r) => prefix(r.filename, r.review.optimizations, 'title')),
        complexity: fileResults[0].review.complexity,
        suggestions: fileResults.flatMap((r) => r.review.suggestions).slice(0, 30),
        optimizedCode: '',
      },
      provider: fileResults[0].provider,
      model: fileResults[0].model,
      latencyMs: fileResults.reduce((s, r) => s + r.latencyMs, 0),
      promptVersion: fileResults[0].promptVersion,
    });

    await githubRequest(token, `/repos/${repo.fullName}/pulls/${prNumber}/reviews`, {
      method: 'POST',
      body: {
        commit_id: headSha,
        event: 'COMMENT',
        body: renderComment({
          score,
          fileResults: fileResults.map((r) => ({ filename: r.filename, review: r.review })),
          skippedFiles: skipped,
          failedFiles,
          reviewUrl: `${env.APP_BASE_URL.replace(/\/$/, '')}/reviews/${row.id}`,
        }),
      },
    });

    await invalidateReviewCaches(completed);
    publishReviewUpdate(completed);
    await WebhookDelivery.setStatus(deliveryId, 'completed', `score ${score}`);
    log.info({ score, files: fileResults.length }, 'PR review posted');
    return { score };
  } catch (err) {
    const retryable = !(err instanceof GithubApiError) || err.retryable;
    const final = !retryable || attemptsMade + 1 >= attempts;
    log.warn({ err: err.message, retryable, final }, 'PR review attempt failed');
    if (final) {
      await WebhookDelivery.setStatus(deliveryId, 'failed', err.message);
      if (!retryable) throw new UnrecoverableError(err.message);
    }
    throw err;
  }
};
