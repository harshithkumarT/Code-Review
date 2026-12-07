import { z } from 'zod';

/**
 * Canonical review shape. The prompt asks the model for exactly this, and every
 * provider's output is parsed through it before it touches the database.
 *
 * Models drift: they return numbers as strings, invent severities, omit keys.
 * Rather than rejecting a mostly-good review for a cosmetic deviation, the
 * schema coerces and defaults what is safe to coerce, and fails only when the
 * output is unusable (no summary or no score).
 */

const severity = z
  .string()
  .transform((s) => s.toLowerCase().trim())
  .pipe(z.enum(['low', 'medium', 'high', 'critical']))
  .catch('medium');

const impact = z
  .string()
  .transform((s) => s.toLowerCase().trim())
  .pipe(z.enum(['low', 'medium', 'high']))
  .catch('medium');

const text = (max) => z.coerce.string().trim().max(max);

const lineNo = z.coerce.number().int().min(0).catch(0);

const bug = z.object({
  line: lineNo.default(0),
  issue: text(1_000).min(1),
  severity: severity.default('medium'),
  suggestion: text(4_000).default(''),
});

const securityIssue = z.object({
  type: text(200).default('General'),
  issue: text(1_000).min(1),
  severity: severity.default('medium'),
  mitigation: text(4_000).default(''),
});

const optimization = z.object({
  title: text(300).min(1),
  description: text(4_000).default(''),
  impact: impact.default('medium'),
});

/** Keep valid items, drop malformed ones, cap the count. */
const listOf = (item, max) =>
  z
    .array(z.unknown())
    .catch([])
    .default([])
    .transform((arr) =>
      arr
        .map((x) => item.safeParse(x))
        .filter((r) => r.success)
        .map((r) => r.data)
        .slice(0, max)
    );

const defaultComplexity = { timeComplexity: 'N/A', spaceComplexity: 'N/A', cyclomaticComplexity: 'N/A' };

export const reviewSchema = z.object({
  summary: text(10_000).min(1),
  score: z.coerce
    .number()
    .refine(Number.isFinite, 'score must be a number')
    .transform((n) => Math.max(0, Math.min(100, Math.round(n)))),
  bugs: listOf(bug, 50),
  securityIssues: listOf(securityIssue, 50),
  optimizations: listOf(optimization, 50),
  complexity: z
    .object({
      timeComplexity: text(100).default('N/A'),
      spaceComplexity: text(100).default('N/A'),
      cyclomaticComplexity: text(100).default('N/A'),
    })
    .catch(defaultComplexity)
    .default(defaultComplexity),
  suggestions: z
    .array(z.unknown())
    .catch([])
    .default([])
    .transform((arr) =>
      arr
        .filter((s) => typeof s === 'string' && s.trim())
        .map((s) => s.trim().slice(0, 1_000))
        .slice(0, 30)
    ),
  optimizedCode: z.coerce.string().default(''),
});

export class AIOutputError extends Error {
  constructor(message, { cause, raw } = {}) {
    super(message, { cause });
    this.name = 'AIOutputError';
    this.raw = typeof raw === 'string' ? raw.slice(0, 2_000) : undefined;
  }
}

/** Strip a markdown fence if the model wrapped its JSON in one. */
const unfence = (raw) => {
  const trimmed = String(raw ?? '').trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : trimmed;
};

/**
 * Parse raw model text into a validated review. Throws AIOutputError when the
 * output cannot be used, which the caller treats as retryable.
 */
export const parseReview = (raw) => {
  let json;
  try {
    json = JSON.parse(unfence(raw));
  } catch (cause) {
    throw new AIOutputError('Model returned invalid JSON', { cause, raw });
  }
  const result = reviewSchema.safeParse(json);
  if (!result.success) {
    const detail = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new AIOutputError(`Model output failed validation: ${detail}`, { raw });
  }
  return result.data;
};
