import * as teams from '../services/team.service.js';
import { Team } from '../models/team.model.js';
import { cache, teamNamespace } from '../services/cache.service.js';
import { ApiResponse } from '../utils/apiResponse.js';

const ok = (res, data, message, status = 200) => res.status(status).json(new ApiResponse(status, data, message));

export const listTeams = async (req, res) =>
  ok(res, { teams: await Team.listForUser(req.user.id) }, 'Teams retrieved.');

export const createTeam = async (req, res) =>
  ok(res, { team: await teams.createTeam(req.user.id, req.valid.body.name) }, 'Team created.', 201);

export const getTeam = async (req, res) =>
  ok(res, { team: await teams.getTeam(req.valid.params.teamId, req.user.id) }, 'Team retrieved.');

export const deleteTeam = async (req, res) => {
  await teams.deleteTeam(req.valid.params.teamId, req.user.id);
  ok(res, null, 'Team deleted.');
};

export const addMember = async (req, res) =>
  ok(res, { members: await teams.addMember(req.valid.params.teamId, req.user.id, req.valid.body) }, 'Member added.', 201);

export const removeMember = async (req, res) => {
  await teams.removeMember(req.valid.params.teamId, req.user.id, req.valid.params.userId);
  ok(res, null, 'Member removed.');
};

export const setRole = async (req, res) =>
  ok(
    res,
    { members: await teams.setRole(req.valid.params.teamId, req.user.id, req.valid.params.userId, req.valid.body.role) },
    'Role updated.'
  );

/**
 * Shared review board. Cached per team (not per user): every member sees the
 * same board, and any change to a team review bumps the team's cache version.
 * Membership is checked before the cache is consulted.
 */
export const getBoard = async (req, res) => {
  const { teamId } = req.valid.params;
  const q = req.valid.query;
  const { reviews, totalCount } = await (async () => {
    const key = await cache.key(teamNamespace(teamId), req.originalUrl);
    // getBoard enforces membership, so it runs first even on a cache hit path.
    const fetch = () =>
      teams.getBoard(teamId, req.user.id, {
        search: q.title || q.search,
        keywords: q.keywords,
        language: q.language,
        status: q.status,
        minScore: q.minScore,
        maxScore: q.maxScore,
        sort: q.sort,
        offset: (q.page - 1) * q.limit,
        limit: q.limit,
      });
    await teams.requireMember(teamId, req.user.id);
    const hit = await cache.get(key);
    if (hit) {
      res.set('X-Cache', 'HIT');
      return hit;
    }
    const fresh = await fetch();
    await cache.set(key, fresh, 30);
    res.set('X-Cache', 'MISS');
    return fresh;
  })();

  ok(
    res,
    {
      reviews,
      pagination: {
        totalCount,
        totalPages: Math.max(1, Math.ceil(totalCount / q.limit)),
        currentPage: q.page,
        limit: q.limit,
      },
    },
    'Team board retrieved.'
  );
};

export const listComments = async (req, res) =>
  ok(res, { comments: await teams.listComments(req.valid.params.id, req.user.id) }, 'Comments retrieved.');

export const addComment = async (req, res) =>
  ok(res, { comment: await teams.addComment(req.valid.params.id, req.user.id, req.valid.body) }, 'Comment added.', 201);

export const deleteComment = async (req, res) => {
  await teams.deleteComment(req.valid.params.id, req.valid.params.commentId, req.user.id);
  ok(res, null, 'Comment deleted.');
};
