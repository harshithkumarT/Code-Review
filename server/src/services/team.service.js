import { Team, ROLE_RANK } from '../models/team.model.js';
import { User } from '../models/user.model.js';
import { CodeReview } from '../models/review.model.js';
import { ApiError } from '../utils/apiError.js';
import { invalidateTeam } from './cache.service.js';
import { publish, rooms, getSocketServer } from '../realtime/publisher.js';

/**
 * Team workspace rules.
 *
 *   owner  - everything, including deleting the team and changing roles
 *   admin  - add/remove members (not owners or other admins)
 *   member - view the board, share their own reviews, comment
 *
 * A team always keeps at least one owner.
 */

const requireRole = async (teamId, userId, minimum) => {
  const role = await Team.roleOf(teamId, userId);
  // 404 rather than 403 for non-members so team ids can't be probed.
  if (!role) throw new ApiError(404, 'Team not found.');
  if (ROLE_RANK[role] < ROLE_RANK[minimum]) throw new ApiError(403, `This action requires the ${minimum} role.`);
  return role;
};

/** Move a connected user's sockets in/out of the team room without a reconnect. */
const syncRoom = (userId, teamId, join) => {
  const io = getSocketServer();
  if (!io) return;
  const sockets = io.in(rooms.user(userId));
  if (join) sockets.socketsJoin(rooms.team(teamId));
  else sockets.socketsLeave(rooms.team(teamId));
};

export const requireMember = (teamId, userId) => requireRole(teamId, userId, 'member');

export const createTeam = (userId, name) => Team.create({ name, createdBy: userId });

export const getTeam = async (teamId, userId) => {
  const team = await Team.findForMember(teamId, userId);
  if (!team) throw new ApiError(404, 'Team not found.');
  return { ...team, members: await Team.members(teamId) };
};

export const addMember = async (teamId, actorId, { email, role }) => {
  const actorRole = await requireRole(teamId, actorId, 'admin');
  if (role === 'admin' && actorRole !== 'owner') throw new ApiError(403, 'Only owners can add admins.');

  const user = await User.findOne({ email });
  if (!user) throw new ApiError(404, 'No account exists with that email. Ask them to sign up first.');
  if (!(await Team.addMember(teamId, user.id, role))) throw new ApiError(409, 'That user is already a member.');

  syncRoom(user.id, teamId, true);
  publish(rooms.user(user.id), 'team:added', { teamId });
  publish(rooms.team(teamId), 'team:members_changed', { teamId });
  return Team.members(teamId);
};

export const removeMember = async (teamId, actorId, targetId) => {
  const isSelf = actorId === targetId;
  const actorRole = isSelf ? await requireRole(teamId, actorId, 'member') : await requireRole(teamId, actorId, 'admin');
  const targetRole = await Team.roleOf(teamId, targetId);
  if (!targetRole) throw new ApiError(404, 'That user is not a member.');

  if (!isSelf && actorRole !== 'owner' && targetRole !== 'member') {
    throw new ApiError(403, 'Only owners can remove admins or owners.');
  }
  if (targetRole === 'owner' && (await Team.ownerCount(teamId)) === 1) {
    throw new ApiError(409, 'A team needs at least one owner. Transfer ownership first.');
  }

  await Team.removeMember(teamId, targetId);
  syncRoom(targetId, teamId, false);
  publish(rooms.user(targetId), 'team:removed', { teamId });
  publish(rooms.team(teamId), 'team:members_changed', { teamId });
  await invalidateTeam(teamId);
};

export const setRole = async (teamId, actorId, targetId, role) => {
  await requireRole(teamId, actorId, 'owner');
  const current = await Team.roleOf(teamId, targetId);
  if (!current) throw new ApiError(404, 'That user is not a member.');
  if (current === 'owner' && role !== 'owner' && (await Team.ownerCount(teamId)) === 1) {
    throw new ApiError(409, 'A team needs at least one owner.');
  }
  await Team.setRole(teamId, targetId, role);
  publish(rooms.team(teamId), 'team:members_changed', { teamId });
  return Team.members(teamId);
};

export const deleteTeam = async (teamId, actorId) => {
  await requireRole(teamId, actorId, 'owner');
  // Notify before deleting so the room still resolves.
  publish(rooms.team(teamId), 'team:deleted', { teamId });
  await Team.delete(teamId);
  await invalidateTeam(teamId);
};

export const getBoard = async (teamId, userId, query) => {
  await requireRole(teamId, userId, 'member');
  return CodeReview.search({ ...query, teamId });
};

// ---- comments ----

const requireReadableReview = async (reviewId, userId) => {
  const review = await CodeReview.findReadable(reviewId, userId);
  if (!review) throw new ApiError(404, 'Code review not found.');
  return review;
};

export const listComments = async (reviewId, userId) => {
  await requireReadableReview(reviewId, userId);
  return Team.listComments(reviewId);
};

export const addComment = async (reviewId, userId, { body, line }) => {
  const review = await requireReadableReview(reviewId, userId);
  const comment = await Team.addComment({ reviewId, userId, body, line });
  const event = { reviewId, comment };
  if (review.teamId) publish(rooms.team(review.teamId), 'review:comment_added', event);
  if (review.user !== userId) publish(rooms.user(review.user), 'review:comment_added', event);
  return comment;
};

export const deleteComment = async (reviewId, commentId, userId) => {
  await requireReadableReview(reviewId, userId);
  if (!(await Team.deleteComment(commentId, reviewId, userId))) {
    throw new ApiError(404, 'Comment not found or not yours to delete.');
  }
};
