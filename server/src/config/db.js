import pg from 'pg';
import { env } from './env.js';
import { logger } from '../lib/logger.js';

const { Pool } = pg;

let pool;

const resolveSsl = () => {
  if (env.DATABASE_SSL === 'true') return { rejectUnauthorized: false };
  if (env.DATABASE_SSL === 'false') return false;
  return /sslmode=require/.test(env.DATABASE_URL) ? { rejectUnauthorized: false } : false;
};

/**
 * Lazily-created shared connection pool.
 */
export const getPool = () => {
  if (!pool) {
    pool = new Pool({
      connectionString: env.DATABASE_URL,
      ssl: resolveSsl(),
      max: env.DATABASE_POOL_MAX,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      // Guard against runaway queries holding connections forever.
      statement_timeout: 30_000,
      application_name: process.env.SERVICE_NAME || 'code-review-api',
    });
    pool.on('error', (err) => logger.error({ err }, 'Idle PostgreSQL client error'));
  }
  return pool;
};

export const query = (text, params) => getPool().query(text, params);

/**
 * Run `fn` inside a transaction. The callback receives a dedicated client and
 * the transaction is rolled back if it throws.
 */
export const withTransaction = async (fn) => {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

export const pingDB = async () => {
  await getPool().query('SELECT 1');
};

export const closeDB = async () => {
  if (pool) {
    const p = pool;
    pool = undefined;
    await p.end();
  }
};

export default { query };
