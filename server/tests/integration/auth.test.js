import request from 'supertest';
import app from '../../src/app.js';
import { query, closeDB } from '../../src/config/db.js';
import { sha256 } from '../../src/lib/crypto.js';
import { registerUser, refreshCookieFrom, ORIGIN, PASSWORD } from '../helpers.js';

afterAll(closeDB);

const refresh = (cookie, origin = ORIGIN) =>
  request(app).post('/api/auth/refresh').set('Origin', origin).set('Cookie', cookie ?? '');

const tokenOf = (cookie) => cookie.split('=')[1];

describe('registration and login', () => {
  it('registers, sets an httpOnly refresh cookie scoped to /api/auth, and returns an access token', async () => {
    const email = `reg-${Date.now()}@example.com`;
    const res = await request(app).post('/api/auth/register').send({ name: 'A', email, password: PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body.data.accessToken).toBeDefined();
    expect(res.body.data.user.password).toBeUndefined();
    const cookie = [].concat(res.headers['set-cookie']).find((c) => c.startsWith('rt='));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
  });

  it('rejects weak passwords and duplicate emails', async () => {
    const weak = await request(app).post('/api/auth/register').send({ name: 'A', email: 'weak@example.com', password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.code).toBe('VALIDATION_FAILED');

    const { email } = await registerUser(app);
    const dup = await request(app).post('/api/auth/register').send({ name: 'B', email: email.toUpperCase(), password: PASSWORD });
    expect(dup.status).toBe(409);
  });

  it('logs in case-insensitively and returns the same error for unknown email and wrong password', async () => {
    const { email } = await registerUser(app);
    expect((await request(app).post('/api/auth/login').send({ email: email.toUpperCase(), password: PASSWORD })).status).toBe(200);

    const wrong = await request(app).post('/api/auth/login').send({ email, password: 'wrongpass1' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrongpass1' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('rejects requests without a valid access token, with a machine-readable code', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    const bad = await request(app).get('/api/auth/me').set('Authorization', 'Bearer not-a-jwt');
    expect(bad.status).toBe(401);
    expect(bad.body.code).toBe('TOKEN_INVALID');
  });
});

describe('refresh token rotation', () => {
  it('issues a new refresh token on every refresh and the new one keeps working', async () => {
    const { cookie } = await registerUser(app);
    const r1 = await refresh(cookie);
    expect(r1.status).toBe(200);
    const next = refreshCookieFrom(r1);
    expect(next).not.toBe(cookie);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${r1.body.data.accessToken}`);
    expect(me.status).toBe(200);
    expect((await refresh(next)).status).toBe(200);
  });

  it('treats a concurrent double-refresh (within the grace window) as benign', async () => {
    const { cookie } = await registerUser(app);
    const r1 = await refresh(cookie);
    expect((await refresh(cookie)).status).toBe(401); // old token rejected...
    expect((await refresh(refreshCookieFrom(r1))).status).toBe(200); // ...but the session survives
  });

  it('revokes the whole token family when a rotated token is replayed (theft detection)', async () => {
    const { cookie } = await registerUser(app);
    const r1 = await refresh(cookie);
    const newest = refreshCookieFrom(r1);
    // Simulate the replay happening well after rotation.
    await query(`UPDATE refresh_tokens SET revoked_at = NOW() - INTERVAL '1 minute' WHERE token_hash = $1`, [
      sha256(tokenOf(cookie)),
    ]);

    expect((await refresh(cookie)).status).toBe(401);
    // The holder of the newest token is logged out too.
    expect((await refresh(newest)).status).toBe(401);
    const { rows } = await query(`SELECT revoked_reason FROM refresh_tokens WHERE token_hash = $1`, [sha256(tokenOf(newest))]);
    expect(rows[0].revoked_reason).toBe('reuse_detected');
  });

  it('refuses refresh from an untrusted origin (CSRF)', async () => {
    const { cookie } = await registerUser(app);
    expect((await refresh(cookie, 'https://evil.example')).status).toBe(403);
  });

  it('logout revokes the refresh token', async () => {
    const { cookie } = await registerUser(app);
    const out = await request(app).post('/api/auth/logout').set('Origin', ORIGIN).set('Cookie', cookie);
    expect(out.status).toBe(200);
    expect((await refresh(cookie)).status).toBe(401);
  });
});

describe('password change', () => {
  it('invalidates other sessions and outstanding access tokens, keeps the current device signed in', async () => {
    const { auth, cookie } = await registerUser(app);
    const res = await request(app)
      .put('/api/users/change-password')
      .set(auth)
      .send({ currentPassword: PASSWORD, newPassword: 'n3wpassword' });
    expect(res.status).toBe(200);

    // The old access token is dead immediately (token version bump), not in 15 minutes.
    const stale = await request(app).get('/api/auth/me').set(auth);
    expect(stale.status).toBe(401);
    expect(stale.body.code).toBe('TOKEN_REVOKED');
    expect((await refresh(cookie)).status).toBe(401);

    const fresh = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${res.body.data.accessToken}`);
    expect(fresh.status).toBe(200);
  });

  it('requires the current password', async () => {
    const { auth } = await registerUser(app);
    const res = await request(app)
      .put('/api/users/change-password')
      .set(auth)
      .send({ currentPassword: 'nope', newPassword: 'n3wpassword' });
    expect(res.status).toBe(400);
  });
});
