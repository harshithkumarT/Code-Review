import pool from '../config/db.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (id) => typeof id === 'string' && UUID_REGEX.test(id);

const COLUMNS = `
  cr.id, cr.id AS "_id", cr.user_id AS "user", cr.team_id AS "teamId", cr.language, cr.title,
  cr.original_code AS "originalCode", cr.reviewed_code AS "reviewedCode", cr.ai_feedback AS "aiFeedback",
  cr.score, cr.bugs, cr.optimizations, cr.security_issues AS "securityIssues", cr.complexity, cr.suggestions,
  cr.status, cr.error_message AS "errorMessage", cr.provider, cr.model, cr.latency_ms AS "latencyMs",
  cr.prompt_version AS "promptVersion", cr.source, cr.source_metadata AS "sourceMetadata",
  cr.created_at AS "createdAt", cr.updated_at AS "updatedAt", cr.completed_at AS "completedAt"`;

// List views omit the (potentially large) code bodies.
const LIST_COLUMNS = `
  cr.id, cr.id AS "_id", cr.user_id AS "user", cr.team_id AS "teamId", cr.language, cr.title, cr.score,
  cr.status, cr.source, cr.complexity,
  jsonb_array_length(cr.bugs) AS "bugCount",
  jsonb_array_length(cr.security_issues) AS "securityIssueCount",
  cr.created_at AS "createdAt", cr.completed_at AS "completedAt"`;

/** Owner, or a member of the team the review is shared with. */
const CAN_READ = `(cr.user_id = $2 OR (cr.team_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM team_members tm WHERE tm.team_id = cr.team_id AND tm.user_id = $2)))`;

const SORTS = {
  newest: 'cr.created_at DESC',
  oldest: 'cr.created_at ASC',
  score_desc: 'cr.score DESC NULLS LAST, cr.created_at DESC',
  score_asc: 'cr.score ASC NULLS LAST, cr.created_at DESC',
};

const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');

/**
 * Code review data access. All SQL is parameterised; identifiers that vary
 * (sort order) come from a fixed allow-list, never from user input.
 */
export const CodeReview = {
  /**
   * Insert a review in `queued` state. With an idempotency key, a retried
   * request returns the existing review instead of creating a duplicate.
   * Returns `{ review, created }`.
   */
  async createQueued({ userId, title, language, code, source = 'web', sourceMetadata = {}, idempotencyKey = null, teamId = null }) {
    const inserted = await pool.query(
      `INSERT INTO code_reviews (user_id, team_id, title, language, original_code, status, source, source_metadata, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, 'queued', $6, $7, $8)
       ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id`,
      [userId, teamId, title, language, code, source, JSON.stringify(sourceMetadata), idempotencyKey]
    );
    if (inserted.rows[0]) {
      return { review: await this.findById(inserted.rows[0].id), created: true };
    }
    const existing = await pool.query(
      `SELECT ${COLUMNS} FROM code_reviews cr WHERE cr.user_id = $1 AND cr.idempotency_key = $2`,
      [userId, idempotencyKey]
    );
    return { review: existing.rows[0], created: false };
  },

  /**
   * Claim a review for processing. Returns null if it is already completed or
   * gone, which makes duplicate job deliveries harmless.
   */
  async markProcessing(id) {
    const { rows } = await pool.query(
      `UPDATE code_reviews cr SET status = 'processing', attempts = attempts + 1, error_message = NULL
       WHERE cr.id = $1 AND cr.status <> 'completed'
       RETURNING ${COLUMNS}`,
      [id]
    );
    return rows[0] || null;
  },

  async markCompleted(id, { review, provider, model, latencyMs, promptVersion }) {
    const { rows } = await pool.query(
      `UPDATE code_reviews cr SET
         status = 'completed', completed_at = NOW(), error_message = NULL,
         ai_feedback = $2, score = $3, bugs = $4, security_issues = $5, optimizations = $6,
         complexity = $7, suggestions = $8, reviewed_code = $9,
         provider = $10, model = $11, latency_ms = $12, prompt_version = $13
       WHERE cr.id = $1
       RETURNING ${COLUMNS}`,
      [
        id,
        review.summary,
        review.score,
        JSON.stringify(review.bugs),
        JSON.stringify(review.securityIssues),
        JSON.stringify(review.optimizations),
        JSON.stringify(review.complexity),
        JSON.stringify(review.suggestions),
        review.optimizedCode,
        provider,
        model,
        latencyMs,
        promptVersion,
      ]
    );
    return rows[0] || null;
  },

  async markFailed(id, message) {
    const { rows } = await pool.query(
      `UPDATE code_reviews cr SET status = 'failed', error_message = $2
       WHERE cr.id = $1 AND cr.status <> 'completed'
       RETURNING ${COLUMNS}`,
      [id, String(message).slice(0, 2_000)]
    );
    return rows[0] || null;
  },

  /** Reset a failed review so it can be re-queued. Owner only. */
  async resetForRetry(id, userId) {
    if (!isUuid(id)) return null;
    const { rows } = await pool.query(
      `UPDATE code_reviews cr SET status = 'queued', error_message = NULL
       WHERE cr.id = $1 AND cr.user_id = $2 AND cr.status = 'failed'
       RETURNING ${COLUMNS}`,
      [id, userId]
    );
    return rows[0] || null;
  },

  /** Reviews stuck in queued/processing longer than `olderThanMinutes` (lost jobs). */
  async findStuck(olderThanMinutes = 15, limit = 100) {
    const { rows } = await pool.query(
      `SELECT cr.id, cr.user_id AS "user", cr.attempts FROM code_reviews cr
       WHERE cr.status IN ('queued', 'processing') AND cr.updated_at < NOW() - make_interval(mins => $1)
       ORDER BY cr.updated_at LIMIT $2`,
      [olderThanMinutes, limit]
    );
    return rows;
  },

  async findById(id) {
    if (!isUuid(id)) return null;
    const { rows } = await pool.query(`SELECT ${COLUMNS} FROM code_reviews cr WHERE cr.id = $1`, [id]);
    return rows[0] || null;
  },

  /** A review the user may read: their own, or one shared with a team they belong to. */
  async findReadable(id, userId) {
    if (!isUuid(id) || !isUuid(userId)) return null;
    const { rows } = await pool.query(
      `SELECT ${COLUMNS} FROM code_reviews cr WHERE cr.id = $1 AND ${CAN_READ}`,
      [id, userId]
    );
    return rows[0] || null;
  },

  /** Backwards-compatible owner-scoped lookup: `findOne({ _id, user })`. */
  async findOne(filter) {
    const id = filter._id || filter.id;
    if (!isUuid(id)) return null;
    if (filter.user === undefined) return this.findById(id);
    if (!isUuid(filter.user)) return null;
    const { rows } = await pool.query(
      `SELECT ${COLUMNS} FROM code_reviews cr WHERE cr.id = $1 AND cr.user_id = $2`,
      [id, filter.user]
    );
    return rows[0] || null;
  },

  async deleteOwned(id, userId) {
    if (!isUuid(id) || !isUuid(userId)) return null;
    const { rows } = await pool.query(
      `DELETE FROM code_reviews WHERE id = $1 AND user_id = $2 RETURNING id, team_id AS "teamId"`,
      [id, userId]
    );
    return rows[0] || null;
  },

  async deleteMany(filter) {
    if (!isUuid(filter.user)) return;
    await pool.query('DELETE FROM code_reviews WHERE user_id = $1', [filter.user]);
  },

  async setTeam(id, userId, teamId) {
    if (!isUuid(id)) return null;
    const { rows } = await pool.query(
      `UPDATE code_reviews cr SET team_id = $3 WHERE cr.id = $1 AND cr.user_id = $2 RETURNING ${COLUMNS}`,
      [id, userId, teamId]
    );
    return rows[0] || null;
  },

  async countDocuments(filter = {}) {
    if (filter.user !== undefined) {
      if (!isUuid(filter.user)) return 0;
      const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM code_reviews WHERE user_id = $1', [filter.user]);
      return rows[0].count;
    }
    const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM code_reviews');
    return rows[0].count;
  },

  /**
   * Search, filter, sort and paginate a user's reviews, or a team's board when
   * `teamId` is given (the caller must already have checked membership).
   */
  async search({ userId, teamId, keywords, search, language, status, minScore, maxScore, startDate, endDate, sort = 'newest', offset = 0, limit = 10 }) {
    const conditions = [];
    const values = [];
    const param = (v) => {
      values.push(v);
      return `$${values.length}`;
    };

    if (teamId) conditions.push(`cr.team_id = ${param(teamId)}`);
    else conditions.push(`cr.user_id = ${param(userId)}`);

    if (keywords?.trim()) {
      conditions.push(
        `to_tsvector('english', coalesce(cr.title, '') || ' ' || coalesce(cr.ai_feedback, '') || ' ' || coalesce(cr.original_code, '') || ' ' || coalesce(cr.reviewed_code, '')) @@ plainto_tsquery('english', ${param(keywords.trim())})`
      );
    } else if (search?.trim()) {
      const p = param(`%${escapeLike(search.trim())}%`);
      conditions.push(`(cr.title ILIKE ${p} OR cr.language ILIKE ${p})`);
    }
    if (language && language !== 'All') conditions.push(`cr.language = ${param(language)}`);
    if (status) conditions.push(`cr.status = ${param(status)}`);
    if (minScore !== undefined) conditions.push(`cr.score >= ${param(minScore)}`);
    if (maxScore !== undefined) conditions.push(`cr.score <= ${param(maxScore)}`);
    if (startDate) conditions.push(`cr.created_at >= ${param(startDate)}`);
    if (endDate) conditions.push(`cr.created_at < ${param(endDate)}::date + 1`);

    const where = conditions.join(' AND ');
    const orderBy = SORTS[sort] || SORTS.newest;

    // One round trip: the window function returns the total alongside the page.
    const { rows } = await pool.query(
      `SELECT ${LIST_COLUMNS}, COUNT(*) OVER()::int AS "totalCount",
              json_build_object('id', u.id, 'name', u.name, 'profileImage', u.profile_image) AS author
       FROM code_reviews cr
       JOIN users u ON u.id = cr.user_id
       WHERE ${where}
       ORDER BY ${orderBy}
       LIMIT ${param(limit)} OFFSET ${param(offset)}`,
      values
    );

    const totalCount = rows[0]?.totalCount ?? 0;
    return { reviews: rows.map(({ totalCount: _t, ...r }) => r), totalCount };
  },

  /** All dashboard analytics in three parallel queries (previously ten sequential ones). */
  async analyticsForUser(userId) {
    const [summary, languages, timeline] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*)::int AS "totalReviews",
           COALESCE(ROUND(AVG(score)), 0)::int AS "averageScore",
           COALESCE(MAX(score), 0)::int AS "bestScore",
           COALESCE(MIN(score), 0)::int AS "worstScore",
           COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS "weeklyReviews",
           COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int AS "monthlyReviews",
           COUNT(*) FILTER (WHERE score >= 90)::int AS s90,
           COUNT(*) FILTER (WHERE score >= 80 AND score < 90)::int AS s80,
           COUNT(*) FILTER (WHERE score >= 70 AND score < 80)::int AS s70,
           COUNT(*) FILTER (WHERE score < 70)::int AS slow
         FROM code_reviews WHERE user_id = $1 AND status = 'completed'`,
        [userId]
      ),
      pool.query(
        `SELECT language, COUNT(*)::int AS count FROM code_reviews
         WHERE user_id = $1 AND status = 'completed' GROUP BY language ORDER BY count DESC`,
        [userId]
      ),
      // Most recent 10 active days, returned oldest-first for charting.
      pool.query(
        `SELECT * FROM (
           SELECT TO_CHAR(created_at, 'YYYY-MM-DD') AS date, COUNT(*)::int AS count, ROUND(AVG(score))::int AS "avgScore"
           FROM code_reviews WHERE user_id = $1 AND status = 'completed'
           GROUP BY 1 ORDER BY 1 DESC LIMIT 10
         ) t ORDER BY date ASC`,
        [userId]
      ),
    ]);

    const s = summary.rows[0];
    return {
      totalReviews: s.totalReviews,
      averageScore: s.averageScore,
      bestScore: s.bestScore,
      worstScore: s.worstScore,
      weeklyReviews: s.weeklyReviews,
      monthlyReviews: s.monthlyReviews,
      mostUsedLanguage: languages.rows[0]?.language || 'N/A',
      languageDistribution: languages.rows,
      scoreDistribution: [
        { range: '90-100', count: s.s90 },
        { range: '80-89', count: s.s80 },
        { range: '70-79', count: s.s70 },
        { range: '<70', count: s.slow },
      ],
      timelineData: timeline.rows,
    };
  },

  async getPlatformAvgScore() {
    const { rows } = await pool.query(
      `SELECT COALESCE(ROUND(AVG(score)), 0)::int AS avg FROM code_reviews WHERE status = 'completed'`
    );
    return rows[0].avg;
  },

  /** Admin listing with author info. */
  async findWithUser({ search, skip, limit }) {
    const values = [];
    let where = '';
    if (search) {
      values.push(`%${escapeLike(search)}%`);
      where = 'WHERE (cr.title ILIKE $1 OR cr.language ILIKE $1)';
    }
    values.push(limit, skip);
    const { rows } = await pool.query(
      `SELECT ${LIST_COLUMNS}, COUNT(*) OVER()::int AS "totalCount",
              json_build_object('id', u.id, '_id', u.id, 'name', u.name, 'email', u.email, 'profileImage', u.profile_image) AS "user"
       FROM code_reviews cr LEFT JOIN users u ON cr.user_id = u.id
       ${where}
       ORDER BY cr.created_at DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return { reviews: rows.map(({ totalCount: _t, ...r }) => r), totalCount: rows[0]?.totalCount ?? 0 };
  },
};
