import { randomBytes } from 'node:crypto';
import pool, { withTransaction } from '../config/db.js';

const slugify = (name) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'team';

export const ROLE_RANK = Object.freeze({ member: 1, admin: 2, owner: 3 });

export const Team = {
  /** Create a team with its creator as owner, atomically. */
  async create({ name, createdBy }) {
    return withTransaction(async (db) => {
      const slug = `${slugify(name)}-${randomBytes(3).toString('hex')}`;
      const { rows } = await db.query(
        `INSERT INTO teams (name, slug, created_by) VALUES ($1, $2, $3)
         RETURNING id, name, slug, created_at AS "createdAt"`,
        [name, slug, createdBy]
      );
      await db.query(`INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'owner')`, [rows[0].id, createdBy]);
      return { ...rows[0], role: 'owner', memberCount: 1, reviewCount: 0 };
    });
  },

  async listForUser(userId) {
    const { rows } = await pool.query(
      `SELECT t.id, t.name, t.slug, t.created_at AS "createdAt", tm.role,
              (SELECT COUNT(*)::int FROM team_members m WHERE m.team_id = t.id) AS "memberCount",
              (SELECT COUNT(*)::int FROM code_reviews cr WHERE cr.team_id = t.id) AS "reviewCount"
       FROM team_members tm JOIN teams t ON t.id = tm.team_id
       WHERE tm.user_id = $1
       ORDER BY t.name`,
      [userId]
    );
    return rows;
  },

  /** The team as seen by a member (includes their role), or null if not a member. */
  async findForMember(teamId, userId) {
    const { rows } = await pool.query(
      `SELECT t.id, t.name, t.slug, t.created_at AS "createdAt", tm.role
       FROM teams t JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = $2
       WHERE t.id = $1`,
      [teamId, userId]
    );
    return rows[0] || null;
  },

  async roleOf(teamId, userId) {
    const { rows } = await pool.query('SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2', [teamId, userId]);
    return rows[0]?.role ?? null;
  },

  async isMember(teamId, userId) {
    return (await this.roleOf(teamId, userId)) !== null;
  },

  async idsForUser(userId) {
    const { rows } = await pool.query('SELECT team_id FROM team_members WHERE user_id = $1', [userId]);
    return rows.map((r) => r.team_id);
  },

  async members(teamId) {
    const { rows } = await pool.query(
      `SELECT u.id, u.name, u.email, u.profile_image AS "profileImage", tm.role, tm.created_at AS "joinedAt"
       FROM team_members tm JOIN users u ON u.id = tm.user_id
       WHERE tm.team_id = $1
       ORDER BY CASE tm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.name`,
      [teamId]
    );
    return rows;
  },

  async addMember(teamId, userId, role = 'member') {
    const { rows } = await pool.query(
      `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (team_id, user_id) DO NOTHING RETURNING user_id`,
      [teamId, userId, role]
    );
    return rows.length > 0;
  },

  async setRole(teamId, userId, role) {
    const { rowCount } = await pool.query(
      'UPDATE team_members SET role = $3 WHERE team_id = $1 AND user_id = $2',
      [teamId, userId, role]
    );
    return rowCount > 0;
  },

  async ownerCount(teamId) {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM team_members WHERE team_id = $1 AND role = 'owner'`,
      [teamId]
    );
    return rows[0].n;
  },

  async removeMember(teamId, userId) {
    const { rowCount } = await pool.query('DELETE FROM team_members WHERE team_id = $1 AND user_id = $2', [teamId, userId]);
    return rowCount > 0;
  },

  async delete(teamId) {
    await pool.query('DELETE FROM teams WHERE id = $1', [teamId]);
  },

  // ---- review discussion ----

  async listComments(reviewId) {
    const { rows } = await pool.query(
      `SELECT c.id, c.body, c.line, c.created_at AS "createdAt",
              json_build_object('id', u.id, 'name', u.name, 'profileImage', u.profile_image) AS author
       FROM review_comments c JOIN users u ON u.id = c.user_id
       WHERE c.review_id = $1 ORDER BY c.created_at`,
      [reviewId]
    );
    return rows;
  },

  async addComment({ reviewId, userId, body, line }) {
    const { rows } = await pool.query(
      `WITH c AS (
         INSERT INTO review_comments (review_id, user_id, body, line) VALUES ($1, $2, $3, $4)
         RETURNING id, body, line, created_at, user_id
       )
       SELECT c.id, c.body, c.line, c.created_at AS "createdAt",
              json_build_object('id', u.id, 'name', u.name, 'profileImage', u.profile_image) AS author
       FROM c JOIN users u ON u.id = c.user_id`,
      [reviewId, userId, body, line ?? null]
    );
    return rows[0];
  },

  /** Authors can delete their own comments; the review owner can delete any. */
  async deleteComment(commentId, reviewId, userId) {
    const { rowCount } = await pool.query(
      `DELETE FROM review_comments c
       WHERE c.id = $1 AND c.review_id = $2
         AND (c.user_id = $3 OR EXISTS (SELECT 1 FROM code_reviews cr WHERE cr.id = c.review_id AND cr.user_id = $3))`,
      [commentId, reviewId, userId]
    );
    return rowCount > 0;
  },
};
