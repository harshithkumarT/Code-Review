import request from 'supertest';
import app from '../../src/app.js';
import { query, closeDB } from '../../src/config/db.js';
import { registerUser, createCompletedReview, waitFor } from '../helpers.js';

afterAll(closeDB);

describe('async review pipeline', () => {
  it('accepts a review with 202, then the worker completes it with a validated result', async () => {
    const { auth } = await registerUser(app);
    const res = await request(app)
      .post('/api/reviews')
      .set(auth)
      .send({ title: 'Adder', language: 'JavaScript', codeSnippet: 'function add(a, b) { return a + b; }' });
    expect(res.status).toBe(202);
    expect(res.headers.location).toBe(`/api/reviews/${res.body.data.review.id}`);
    expect(['queued', 'processing']).toContain(res.body.data.review.status);

    const done = await waitFor(async () => {
      const r = await request(app).get(`/api/reviews/${res.body.data.review.id}`).set(auth);
      return r.body.data.review.status === 'completed' ? r.body.data.review : null;
    });
    expect(done.score).toBe(75);
    expect(done.provider).toBe('mock');
    expect(done.promptVersion).toMatch(/^\d{4}\./);
    expect(done.aiFeedback).toMatch(/Mock review/);
    expect(done.isOwner).toBe(true);
  });

  it('is idempotent with an Idempotency-Key', async () => {
    const { auth } = await registerUser(app);
    const send = () =>
      request(app)
        .post('/api/reviews')
        .set({ ...auth, 'Idempotency-Key': 'retry-safe-key-1' })
        .send({ title: 'Once', language: 'Python', codeSnippet: 'def f():\n    return 1\n' });
    const a = await send();
    const b = await send();
    expect(a.status).toBe(202);
    expect(b.status).toBe(200);
    expect(b.body.data.review.id).toBe(a.body.data.review.id);
  });

  it('validates input with field-level errors', async () => {
    const { auth } = await registerUser(app);
    const res = await request(app).post('/api/reviews').set(auth).send({ title: '', language: 'COBOL', codeSnippet: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors.map((e) => e.field).sort()).toEqual(['codeSnippet', 'language', 'title']);
  });

  it('accepts a file upload and infers the language from the extension', async () => {
    const { auth } = await registerUser(app);
    const res = await request(app)
      .post('/api/reviews/upload-file')
      .set(auth)
      .attach('codeFile', Buffer.from('def greet(name):\n    return f"hi {name}"\n'), 'greet.py');
    expect(res.status).toBe(202);
    expect(res.body.data.review.language).toBe('Python');
    expect(res.body.data.review.source).toBe('upload');
  });

  it('rejects unsupported upload types', async () => {
    const { auth } = await registerUser(app);
    const res = await request(app).post('/api/reviews/upload-file').set(auth).attach('codeFile', Buffer.from('<html>'), 'x.html');
    expect(res.status).toBe(400);
  });
});

describe('access control', () => {
  it("never exposes another user's review", async () => {
    const owner = await registerUser(app);
    const other = await registerUser(app);
    const review = await createCompletedReview(app, owner.auth);

    expect((await request(app).get(`/api/reviews/${review.id}`).set(other.auth)).status).toBe(404);
    expect((await request(app).delete(`/api/reviews/${review.id}`).set(other.auth)).status).toBe(404);
    expect((await request(app).post('/api/favorites/toggle').set(other.auth).send({ reviewId: review.id })).status).toBe(404);
    expect((await request(app).get(`/api/reports/${review.id}/pdf`).set(other.auth)).status).toBe(404);
  });

  it('returns 400 for malformed ids instead of a database error', async () => {
    const { auth } = await registerUser(app);
    expect((await request(app).get('/api/reviews/not-a-uuid').set(auth)).status).toBe(400);
  });
});

describe('listing, analytics and cache invalidation', () => {
  it('lists, filters and paginates; a new review is visible immediately despite caching', async () => {
    const { auth } = await registerUser(app);
    await createCompletedReview(app, auth, { title: 'Alpha', language: 'Go', codeSnippet: 'package main\nfunc main() {}' });

    const first = await request(app).get('/api/reviews?limit=5').set(auth);
    expect(first.status).toBe(200);
    expect(first.body.data.pagination.totalCount).toBe(1);
    expect(first.body.data.reviews[0].originalCode).toBeUndefined(); // list payloads exclude code
    expect((await request(app).get('/api/reviews?limit=5').set(auth)).headers['x-cache']).toBe('HIT');

    await createCompletedReview(app, auth, { title: 'Beta' });
    const after = await request(app).get('/api/reviews?limit=5').set(auth);
    expect(after.body.data.pagination.totalCount).toBe(2);

    const filtered = await request(app).get('/api/reviews?language=Go&search=alp').set(auth);
    expect(filtered.body.data.reviews.map((r) => r.title)).toEqual(['Alpha']);
  });

  it('computes analytics from completed reviews only', async () => {
    const { auth, user } = await registerUser(app);
    await createCompletedReview(app, auth);
    await query(
      `INSERT INTO code_reviews (user_id, title, language, original_code, status, score) VALUES ($1, 'pending', 'Go', 'x', 'queued', 0)`,
      [user.id]
    );
    const res = await request(app).get('/api/reviews/analytics').set(auth);
    expect(res.body.data.totalReviews).toBe(1);
    expect(res.body.data.averageScore).toBe(75);
    expect(res.body.data.scoreDistribution.find((b) => b.range === '70-79').count).toBe(1);
  });
});

describe('delete and retry', () => {
  it('deletes a review (previously a 500 due to a history FK violation)', async () => {
    const { auth } = await registerUser(app);
    const review = await createCompletedReview(app, auth);
    expect((await request(app).delete(`/api/reviews/${review.id}`).set(auth)).status).toBe(200);
    expect((await request(app).get(`/api/reviews/${review.id}`).set(auth)).status).toBe(404);
  });

  it('retries only failed reviews', async () => {
    const { auth } = await registerUser(app);
    const review = await createCompletedReview(app, auth);
    expect((await request(app).post(`/api/reviews/${review.id}/retry`).set(auth)).status).toBe(409);

    await query(`UPDATE code_reviews SET status = 'failed', error_message = 'boom' WHERE id = $1`, [review.id]);
    expect((await request(app).post(`/api/reviews/${review.id}/retry`).set(auth)).status).toBe(202);
    await waitFor(async () => {
      const r = await request(app).get(`/api/reviews/${review.id}`).set(auth);
      return r.body.data.review.status === 'completed';
    });
  });
});

describe('platform', () => {
  it('serves liveness and readiness', async () => {
    expect((await request(app).get('/health/live')).status).toBe(200);
    const ready = await request(app).get('/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.checks.database).toBe('ok');
  });

  it('sets security headers and echoes a request id', async () => {
    const res = await request(app).get('/api/health').set('X-Request-Id', 'trace-abc-123');
    expect(res.headers['x-request-id']).toBe('trace-abc-123');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('does not grant CORS to unknown origins', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns JSON 404s for unknown routes', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });
});
