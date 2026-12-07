import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getPool, closeDB } from '../config/db.js';
import { logger } from '../lib/logger.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

// Every instance that boots at once contends on the same advisory lock, so
// exactly one applies migrations and the rest wait, then see nothing to do.
const MIGRATION_LOCK_ID = 727_001;

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/**
 * Apply pending SQL migrations in filename order, each in its own transaction.
 * Already-applied files are checksum-verified so an edited migration is caught
 * instead of silently diverging between environments.
 */
export const runMigrations = async () => {
  const client = await getPool().connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        checksum CHAR(64) NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);

    const { rows } = await client.query('SELECT version, checksum FROM schema_migrations');
    const applied = new Map(rows.map((r) => [r.version, r.checksum]));

    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
    let count = 0;

    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      // Normalise line endings so a Windows checkout produces the same checksum as CI.
      const sql = (await readFile(path.join(MIGRATIONS_DIR, file), 'utf8')).replace(/\r\n/g, '\n');
      const checksum = sha256(sql);

      if (applied.has(version)) {
        if (applied.get(version) !== checksum) {
          throw new Error(`Migration ${version} was modified after being applied. Add a new migration instead.`);
        }
        continue;
      }

      logger.info({ version }, 'Applying migration');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [version, checksum]);
        await client.query('COMMIT');
        count += 1;
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${version} failed: ${err.message}`, { cause: err });
      }
    }

    logger.info({ applied: count, total: files.length }, 'Database migrations up to date');
    return count;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {});
    client.release();
  }
};

// `node src/db/migrate.js` is the release step in Docker, CI and Render.
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  runMigrations()
    .then(() => closeDB())
    .then(() => process.exit(0))
    .catch((err) => {
      logger.fatal({ err }, 'Migration failed');
      process.exit(1);
    });
}
