import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { CODE_REVIEW_SYSTEM_PROMPT, PROMPT_VERSION, buildUserCodePrompt } from '../utils/prompts.js';
import { parseReview, AIOutputError } from './ai/schema.js';

/**
 * AI review engine.
 *
 * - Every provider call has a hard timeout.
 * - Transient failures (timeouts, 429, 5xx, unparseable output) are retried with
 *   exponential backoff and full jitter, then the fallback provider is tried.
 * - Non-transient failures (bad API key, 400) fail fast; retrying cannot help.
 * - There is no silent fake result. The old engine returned a hardcoded score of
 *   88 whenever a provider failed, which stored fabricated reviews as real ones.
 *   A mock is used only when AI_PROVIDER=mock (dev/test), and production config
 *   validation forbids it.
 */

export class AIProviderError extends Error {
  constructor(message, { provider, status, retryable, cause } = {}) {
    super(message, { cause });
    this.name = 'AIProviderError';
    this.provider = provider;
    this.status = status;
    this.retryable = retryable;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt) => Math.random() * Math.min(8_000, 500 * 2 ** attempt);

const isRetryable = (err) => {
  if (err instanceof AIOutputError) return true;
  if (err instanceof AIProviderError) return err.retryable;
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') return true;
  // An exhausted balance is a 429 too, but waiting will not fix it: fail over
  // to the next provider immediately instead of burning the retry budget.
  if (err?.code === 'insufficient_quota' || err?.error?.code === 'insufficient_quota') return false;
  const status = err?.status;
  if (status === 429 || (typeof status === 'number' && status >= 500)) return true;
  return ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_SOCKET'].includes(err?.code);
};

// ---- providers ----

let geminiClient;
let openaiClient;

const providers = {
  gemini: {
    configured: () => Boolean(env.GEMINI_API_KEY),
    model: () => env.GEMINI_MODEL,
    async call({ system, user, signal }) {
      if (!geminiClient) {
        const { GoogleGenAI } = await import('@google/genai');
        geminiClient = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
      }
      const response = await geminiClient.models.generateContent({
        model: env.GEMINI_MODEL,
        contents: [{ role: 'user', parts: [{ text: user }] }],
        config: {
          systemInstruction: system,
          responseMimeType: 'application/json',
          temperature: 0.2,
          abortSignal: signal,
        },
      });
      return response.text;
    },
  },

  openai: {
    configured: () => Boolean(env.OPENAI_API_KEY),
    model: () => env.OPENAI_MODEL,
    async call({ system, user, signal }) {
      if (!openaiClient) {
        const mod = await import('openai');
        const OpenAI = mod.default || mod.OpenAI;
        // Retries are handled here, uniformly across providers.
        openaiClient = new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 0 });
      }
      const completion = await openaiClient.chat.completions.create(
        {
          model: env.OPENAI_MODEL,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          response_format: { type: 'json_object' },
          // No `temperature`: GPT-5-family models reject non-default values,
          // and output determinism comes from the strict schema instead.
        },
        { signal }
      );
      return completion.choices[0]?.message?.content;
    },
  },

  mock: {
    configured: () => true,
    model: () => 'mock-1',
    async call({ code, language }) {
      const lines = code.split('\n').length;
      return JSON.stringify({
        summary: `Mock review of ${lines} lines of ${language}. Configure GEMINI_API_KEY or OPENAI_API_KEY for real reviews.`,
        score: 75,
        bugs: [],
        securityIssues: [],
        optimizations: [],
        complexity: { timeComplexity: 'N/A', spaceComplexity: 'N/A', cyclomaticComplexity: 'N/A' },
        suggestions: ['This is mock output.'],
        optimizedCode: code,
      });
    },
  },
};

const callWithTimeout = async (provider, args) => {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('AI provider timed out', 'TimeoutError')),
    env.AI_TIMEOUT_MS
  );
  try {
    // Race as well as abort: not every SDK honours the signal promptly.
    return await Promise.race([
      provider.call({ ...args, signal: controller.signal }),
      new Promise((_, reject) =>
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
      ),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

const runProvider = async (name, args) => {
  const provider = providers[name];
  let lastErr;
  for (let attempt = 0; attempt <= env.AI_MAX_RETRIES; attempt += 1) {
    const started = Date.now();
    try {
      const raw = await callWithTimeout(provider, args);
      const review = parseReview(raw);
      return { review, provider: name, model: provider.model(), latencyMs: Date.now() - started };
    } catch (err) {
      lastErr = err;
      const retryable = isRetryable(err);
      logger.warn(
        { provider: name, attempt, retryable, err: err.message, status: err.status },
        'AI provider attempt failed'
      );
      if (!retryable || attempt === env.AI_MAX_RETRIES) break;
      await sleep(backoff(attempt));
    }
  }
  throw new AIProviderError(`${name} failed: ${lastErr?.message}`, {
    provider: name,
    status: lastErr?.status,
    retryable: isRetryable(lastErr),
    cause: lastErr,
  });
};

const providerChain = (preferred) => {
  const primary = preferred || env.AI_PROVIDER;
  if (primary === 'mock') return ['mock'];
  const chain = [primary];
  if (env.AI_FALLBACK_PROVIDER !== 'none' && env.AI_FALLBACK_PROVIDER !== primary) {
    chain.push(env.AI_FALLBACK_PROVIDER);
  }
  return chain.filter((p) => providers[p].configured());
};

/**
 * Review `code` and return `{ review, provider, model, latencyMs, promptVersion }`.
 * Throws AIProviderError when every configured provider fails.
 */
export const generateCodeReview = async (code, language, options = {}) => {
  const chain = providerChain(options.provider);
  if (chain.length === 0) {
    throw new AIProviderError('No AI provider is configured. Set GEMINI_API_KEY or OPENAI_API_KEY.', {
      retryable: false,
    });
  }

  const args = {
    code,
    language,
    system: CODE_REVIEW_SYSTEM_PROMPT,
    user: buildUserCodePrompt(code, language, options),
  };

  let lastErr;
  for (const name of chain) {
    try {
      const result = await runProvider(name, args);
      return { ...result, promptVersion: PROMPT_VERSION };
    } catch (err) {
      lastErr = err;
      if (chain.at(-1) !== name) logger.warn({ from: name }, 'Falling back to next AI provider');
    }
  }
  throw lastErr;
};

// Exposed for unit tests.
export const __test = { isRetryable, providerChain };
