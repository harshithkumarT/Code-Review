import { jest } from '@jest/globals';

// Drive the AI engine from the test so every failure mode is deterministic.
const generateCodeReview = jest.fn();
jest.unstable_mockModule('../../src/services/ai.service.js', () => ({
  AIProviderError: class AIProviderError extends Error {
    constructor(message, { retryable } = {}) {
      super(message);
      this.retryable = retryable;
    }
  },
  generateCodeReview,
}));

const { UnrecoverableError } = await import('bullmq');
const { AIProviderError } = await import('../../src/services/ai.service.js');
const { default: app } = await import('../../src/app.js');
const { closeDB } = await import('../../src/config/db.js');
const { CodeReview } = await import('../../src/models/review.model.js');
const { processReviewJob } = await import('../../src/workers/review.processor.js');
const { registerUser } = await import('../helpers.js');

afterAll(closeDB);

let userId;
beforeAll(async () => {
  ({ user: { id: userId } } = await registerUser(app));
});
beforeEach(() => generateCodeReview.mockReset());

const queued = async () =>
  (await CodeReview.createQueued({ userId, title: 'p', language: 'JavaScript', code: 'let a = 1;' })).review;

describe('review job processor', () => {
  it('keeps the review processing between retryable failures, then fails it with a stable message', async () => {
    const review = await queued();
    generateCodeReview.mockRejectedValue(new AIProviderError('upstream 503 secret-detail', { provider: 'gemini', status: 503, retryable: true }));

    await expect(processReviewJob({ reviewId: review.id }, { attemptsMade: 0, attempts: 2 })).rejects.toThrow('upstream 503');
    expect((await CodeReview.findById(review.id)).status).toBe('processing');

    await expect(processReviewJob({ reviewId: review.id }, { attemptsMade: 1, attempts: 2 })).rejects.toThrow('upstream 503');
    const failed = await CodeReview.findById(review.id);
    expect(failed.status).toBe('failed');
    // Provider internals never reach the user.
    expect(failed.errorMessage).toMatch(/temporarily unavailable/);
    expect(failed.errorMessage).not.toContain('secret-detail');
  });

  it('fails immediately and stops BullMQ retries on a non-retryable error', async () => {
    const review = await queued();
    generateCodeReview.mockRejectedValue(
      new AIProviderError('gemini failed: {"error":{"code":400,"message":"API key not valid"}}', { retryable: false })
    );

    await expect(processReviewJob({ reviewId: review.id }, { attemptsMade: 0, attempts: 3 })).rejects.toBeInstanceOf(UnrecoverableError);
    const failed = await CodeReview.findById(review.id);
    expect(failed.status).toBe('failed');
    expect(failed.errorMessage).toMatch(/could not be generated/);
    expect(failed.errorMessage).not.toContain('API key');
  });

  it('skips a job whose review is already completed (duplicate delivery)', async () => {
    const review = await queued();
    generateCodeReview.mockResolvedValue({
      review: { summary: 'ok', score: 90, bugs: [], securityIssues: [], optimizations: [], complexity: {}, suggestions: [], optimizedCode: '' },
      provider: 'mock', model: 'mock-1', latencyMs: 1, promptVersion: 'test',
    });

    expect(await processReviewJob({ reviewId: review.id })).toEqual({ score: 90 });
    expect(await processReviewJob({ reviewId: review.id })).toEqual({ skipped: true });
    expect(generateCodeReview).toHaveBeenCalledTimes(1);
  });
});
