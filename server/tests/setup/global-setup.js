import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Create the test database if needed, migrate it with the real migration
 * runner, and start from empty tables.
 */
export default async () => {
  const url = new URL(process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@localhost:55432/code_review_test');
  const dbName = url.pathname.slice(1);

  const admin = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString() });
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!exists.rowCount) await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`);
  await admin.end();

  execFileSync(process.execPath, ['src/db/migrate.js'], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: url.toString(),
      JWT_ACCESS_SECRET: 'test-access-secret-test-access-secret-0123',
    },
  });

  const db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  await db.query('TRUNCATE users, teams, github_repositories, github_webhook_deliveries RESTART IDENTITY CASCADE');
  await db.end();
};
