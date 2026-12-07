import { jest } from '@jest/globals';
import request from 'supertest';

// Capture outgoing email instead of sending it.
const sent = [];
jest.unstable_mockModule('../../src/services/email.service.js', () => ({
  sendEmail: jest.fn(async (m) => sent.push(m)),
  sendPasswordResetEmail: jest.fn(async (m) => sent.push({ kind: 'reset', ...m })),
  sendPasswordChangedEmail: jest.fn(async (m) => sent.push({ kind: 'changed', ...m })),
}));

const { default: app } = await import('../../src/app.js');
const { closeDB } = await import('../../src/config/db.js');
const { registerUser, PASSWORD } = await import('../helpers.js');

afterAll(closeDB);

const tokenFromLastReset = () => new URL(sent.filter((m) => m.kind === 'reset').at(-1).resetUrl).searchParams.get('token');

describe('password reset', () => {
  it('responds identically for unknown emails and sends nothing', async () => {
    const before = sent.length;
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'ghost@example.com' });
    expect(res.status).toBe(202);
    expect(sent.length).toBe(before);
  });

  it('resets the password with a single-use link and revokes existing sessions', async () => {
    const { email, auth } = await registerUser(app);
    expect((await request(app).post('/api/auth/forgot-password').send({ email })).status).toBe(202);
    const token = tokenFromLastReset();
    expect(token).toBeTruthy();

    const reset = await request(app).post('/api/auth/reset-password').send({ token, password: 'brandn3wpass' });
    expect(reset.status).toBe(200);

    expect((await request(app).get('/api/auth/me').set(auth)).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email, password: 'brandn3wpass' })).status).toBe(200);

    // Single use.
    expect((await request(app).post('/api/auth/reset-password').send({ token, password: 'an0therpass' })).status).toBe(400);
    expect(sent.some((m) => m.kind === 'changed' && m.to === email)).toBe(true);
  });

  it('only the most recent link works', async () => {
    const { email } = await registerUser(app);
    await request(app).post('/api/auth/forgot-password').send({ email });
    const first = tokenFromLastReset();
    await request(app).post('/api/auth/forgot-password').send({ email });
    const second = tokenFromLastReset();
    expect((await request(app).post('/api/auth/reset-password').send({ token: first, password: 'brandn3wpass' })).status).toBe(400);
    expect((await request(app).post('/api/auth/reset-password').send({ token: second, password: 'brandn3wpass' })).status).toBe(200);
  });
});
