import pool from '../config/db.js';

const PUBLIC = `id, full_name AS "fullName", owner_user_id AS "ownerUserId", team_id AS "teamId",
  active, created_at AS "createdAt"`;

export const GithubRepository = {
  async create({ fullName, ownerUserId, teamId, webhookSecretEnc, accessTokenEnc }) {
    const { rows } = await pool.query(
      `INSERT INTO github_repositories (full_name, owner_user_id, team_id, webhook_secret_enc, access_token_enc)
       VALUES (lower($1), $2, $3, $4, $5) RETURNING ${PUBLIC}`,
      [fullName, ownerUserId, teamId, webhookSecretEnc, accessTokenEnc]
    );
    return rows[0];
  },

  async listForOwner(userId) {
    const { rows } = await pool.query(
      `SELECT ${PUBLIC} FROM github_repositories WHERE owner_user_id = $1 ORDER BY full_name`,
      [userId]
    );
    return rows;
  },

  /** Includes encrypted secrets: internal use only, never returned to clients. */
  async findByFullNameWithSecrets(fullName) {
    const { rows } = await pool.query(
      `SELECT ${PUBLIC}, webhook_secret_enc AS "webhookSecretEnc", access_token_enc AS "accessTokenEnc"
       FROM github_repositories WHERE full_name = lower($1)`,
      [fullName]
    );
    return rows[0] || null;
  },

  async findByIdWithSecrets(id) {
    const { rows } = await pool.query(
      `SELECT ${PUBLIC}, webhook_secret_enc AS "webhookSecretEnc", access_token_enc AS "accessTokenEnc"
       FROM github_repositories WHERE id = $1`,
      [id]
    );
    return rows[0] || null;
  },

  async deleteOwned(id, userId) {
    const { rowCount } = await pool.query('DELETE FROM github_repositories WHERE id = $1 AND owner_user_id = $2', [id, userId]);
    return rowCount > 0;
  },
};

export const WebhookDelivery = {
  /** Returns false when the delivery id was already seen (GitHub redelivery). */
  async record({ deliveryId, repositoryId, event, action }) {
    const { rowCount } = await pool.query(
      `INSERT INTO github_webhook_deliveries (delivery_id, repository_id, event, action)
       VALUES ($1, $2, $3, $4) ON CONFLICT (delivery_id) DO NOTHING`,
      [deliveryId, repositoryId, event, action ?? null]
    );
    return rowCount > 0;
  },

  async setStatus(deliveryId, status, detail = null) {
    await pool.query(
      'UPDATE github_webhook_deliveries SET status = $2, detail = $3 WHERE delivery_id = $1',
      [deliveryId, status, detail ? String(detail).slice(0, 2_000) : null]
    );
  },
};
