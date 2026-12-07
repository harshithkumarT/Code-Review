import { randomUUID } from 'node:crypto';
import request from 'supertest';

export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'passw0rd1';

export const refreshCookieFrom = (res) => {
  const raw = [].concat(res.headers['set-cookie'] || []).find((c) => c.startsWith('rt='));
  return raw ? raw.split(';')[0] : null;
};

export const registerUser = async (app, overrides = {}) => {
  const email = `u-${randomUUID()}@example.com`;
  const res = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Test User', email, password: PASSWORD, ...overrides });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    email,
    user: res.body.data.user,
    token: res.body.data.accessToken,
    cookie: refreshCookieFrom(res),
    auth: { Authorization: `Bearer ${res.body.data.accessToken}` },
  };
};

export const waitFor = async (fn, { timeout = 8_000, interval = 50 } = {}) => {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, interval));
  }
};

/** Submit a review and wait for the in-process worker to finish it. */
export const createCompletedReview = async (app, auth, body = {}) => {
  const res = await request(app)
    .post('/api/reviews')
    .set(auth)
    .send({ title: 'Sample', language: 'JavaScript', codeSnippet: 'function add(a, b) { return a + b; }', ...body });
  if (res.status !== 202) throw new Error(`submit failed: ${res.status} ${JSON.stringify(res.body)}`);
  const id = res.body.data.review.id;
  return waitFor(async () => {
    const r = await request(app).get(`/api/reviews/${id}`).set(auth);
    return ['completed', 'failed'].includes(r.body.data?.review?.status) ? r.body.data.review : null;
  });
};
