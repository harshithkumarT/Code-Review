import { z } from 'zod';

const uuid = z.string().uuid('Invalid id.');

export const teamIdParam = z.object({ teamId: uuid });
export const memberParam = z.object({ teamId: uuid, userId: uuid });
export const commentParam = z.object({ id: uuid, commentId: uuid });

export const createTeamSchema = z.object({
  name: z.string().trim().min(2, 'Team name must be at least 2 characters.').max(120),
});

export const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email('A valid email is required.'),
  role: z.enum(['member', 'admin']).default('member'),
});

export const setRoleSchema = z.object({ role: z.enum(['member', 'admin', 'owner']) });

export const commentSchema = z.object({
  body: z.string().trim().min(1, 'Comment cannot be empty.').max(5_000),
  line: z.number().int().min(0).nullable().optional(),
});
