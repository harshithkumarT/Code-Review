import { z } from 'zod';
import { env } from '../config/env.js';

const uuid = z.string().uuid('Invalid id.');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates must be YYYY-MM-DD.');
const flag = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .transform((v) => v === true || v === 'true')
  .optional();

export const LANGUAGES = [
  'JavaScript', 'TypeScript', 'Python', 'Java', 'Kotlin', 'C', 'C++', 'C#', 'Go', 'Rust', 'Ruby', 'PHP', 'Swift', 'SQL',
];

export const reviewOptionsSchema = z.object({
  checkSecurity: flag,
  checkPerformance: flag,
  checkCleanCode: flag,
  calculateComplexity: flag,
});

export const createReviewSchema = reviewOptionsSchema.extend({
  title: z.string().trim().min(1, 'Title is required.').max(200),
  language: z.enum(LANGUAGES, { message: `Language must be one of: ${LANGUAGES.join(', ')}` }),
  codeSnippet: z
    .string()
    .refine((s) => s.trim().length >= 10, 'Code must contain at least 10 characters.')
    .refine(
      (s) => s.length <= env.REVIEW_MAX_CODE_CHARS,
      `Code must be at most ${env.REVIEW_MAX_CODE_CHARS} characters.`
    ),
  teamId: uuid.optional(),
});

export const uploadReviewSchema = reviewOptionsSchema.extend({
  title: z.string().trim().max(200).optional(),
  language: z.enum(LANGUAGES).optional(),
  teamId: uuid.optional(),
});

/** The UI sends empty strings for cleared filters; treat them as absent. */
const blankToUndefined = (v) => (v === '' ? undefined : v);

export const listReviewsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  sort: z.enum(['newest', 'oldest', 'score_desc', 'score_asc']).default('newest'),
  search: z.preprocess(blankToUndefined, z.string().trim().max(200).optional()),
  title: z.preprocess(blankToUndefined, z.string().trim().max(200).optional()),
  keywords: z.preprocess(blankToUndefined, z.string().trim().max(200).optional()),
  language: z.preprocess(blankToUndefined, z.string().max(50).optional()),
  status: z.preprocess(blankToUndefined, z.enum(['queued', 'processing', 'completed', 'failed']).optional()),
  minScore: z.preprocess(blankToUndefined, z.coerce.number().int().min(0).max(100).optional()),
  maxScore: z.preprocess(blankToUndefined, z.coerce.number().int().min(0).max(100).optional()),
  startDate: z.preprocess(blankToUndefined, isoDate.optional()),
  endDate: z.preprocess(blankToUndefined, isoDate.optional()),
});

export const idParamSchema = z.object({ id: uuid });

export const shareReviewSchema = z.object({ teamId: uuid.nullable() });
