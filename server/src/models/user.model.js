import bcrypt from 'bcryptjs';
import pool from '../config/db.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (id) => typeof id === 'string' && UUID_REGEX.test(id);

const BCRYPT_ROUNDS = 12;
// Compared against when the user does not exist, so login timing is uniform.
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', BCRYPT_ROUNDS);

const PUBLIC_COLUMNS = `id, id AS "_id", name, email, role, profile_image AS "profileImage",
  token_version AS "tokenVersion", created_at AS "createdAt", updated_at AS "updatedAt"`;
const WITH_PASSWORD = `${PUBLIC_COLUMNS}, password`;

// Only these fields can be changed through findByIdAndUpdate.
const UPDATABLE = { name: 'name', email: 'email', profileImage: 'profile_image', role: 'role' };
const SORTABLE = { createdAt: 'created_at', name: 'name', email: 'email' };

export const User = {
  async create({ name, email, password, role = 'user', profileImage }) {
    const hashed = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const columns = ['name', 'email', 'password', 'role'];
    const values = [name, email.toLowerCase(), hashed, role];
    // Omit profile_image when not supplied so the column default applies.
    if (profileImage) {
      columns.push('profile_image');
      values.push(profileImage);
    }
    const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
    const { rows } = await pool.query(
      `INSERT INTO users (${columns.join(', ')}) VALUES (${placeholders}) RETURNING ${PUBLIC_COLUMNS}`,
      values
    );
    return rows[0];
  },

  async findOne({ email }, { selectPassword = false } = {}) {
    const { rows } = await pool.query(
      `SELECT ${selectPassword ? WITH_PASSWORD : PUBLIC_COLUMNS} FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [email]
    );
    return rows[0] || null;
  },

  async findById(id, { selectPassword = false } = {}, db = pool) {
    if (!isUuid(id)) return null;
    const { rows } = await db.query(
      `SELECT ${selectPassword ? WITH_PASSWORD : PUBLIC_COLUMNS} FROM users WHERE id = $1`,
      [id]
    );
    return rows[0] || null;
  },

  /** Constant-work password check; safe to call with a missing hash. */
  async verifyPassword(plain, hash) {
    const ok = await bcrypt.compare(String(plain ?? ''), hash || DUMMY_HASH);
    return Boolean(hash) && ok;
  },

  async setPassword(id, newPassword, db = pool) {
    const hashed = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await db.query('UPDATE users SET password = $1 WHERE id = $2', [hashed, id]);
  },

  async findByIdAndUpdate(id, updates) {
    if (!isUuid(id)) return null;
    const sets = [];
    const values = [];
    for (const [key, value] of Object.entries(updates)) {
      const column = UPDATABLE[key];
      if (!column) throw new Error(`Field "${key}" is not updatable`);
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    }
    if (sets.length === 0) return this.findById(id);
    values.push(id);
    const { rows } = await pool.query(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING ${PUBLIC_COLUMNS}`,
      values
    );
    return rows[0] || null;
  },

  async findByIdAndDelete(id) {
    if (!isUuid(id)) return null;
    const { rows } = await pool.query('DELETE FROM users WHERE id = $1 RETURNING id, id AS "_id"', [id]);
    return rows[0] || null;
  },

  async countDocuments(filter = {}) {
    if (filter.role) {
      const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM users WHERE role = $1', [filter.role]);
      return rows[0].count;
    }
    const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM users');
    return rows[0].count;
  },

  async findWithPagination({ search, skip, limit, sort = { createdAt: -1 } }) {
    const values = [];
    let where = '';
    if (search) {
      values.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`);
      where = 'WHERE (name ILIKE $1 OR email ILIKE $1)';
    }
    const [sortKey, sortDir] = Object.entries(sort)[0] || ['createdAt', -1];
    const orderBy = `${SORTABLE[sortKey] || 'created_at'} ${sortDir === 1 ? 'ASC' : 'DESC'}`;
    values.push(limit, skip);
    const { rows } = await pool.query(
      `SELECT ${PUBLIC_COLUMNS}, COUNT(*) OVER()::int AS "totalCount" FROM users ${where}
       ORDER BY ${orderBy} LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return { users: rows.map(({ totalCount: _t, ...u }) => u), totalCount: rows[0]?.totalCount ?? 0 };
  },
};
