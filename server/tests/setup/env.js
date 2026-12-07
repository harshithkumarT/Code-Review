// Runs before every test file, before any application module is imported.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@localhost:55432/code_review_test';
// Tests exercise the in-process queue and memory cache paths; Redis paths are covered by the compose smoke run.
delete process.env.REDIS_URL;
process.env.JWT_ACCESS_SECRET = 'test-access-secret-test-access-secret-0123';
process.env.ENCRYPTION_KEY = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
process.env.AI_PROVIDER = 'mock';
process.env.AI_FALLBACK_PROVIDER = 'none';
process.env.EMAIL_PROVIDER = 'console';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.APP_BASE_URL = 'http://localhost:5173';
process.env.GITHUB_API_URL = 'https://api.github.test';
