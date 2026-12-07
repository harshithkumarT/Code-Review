import request from 'supertest';
import app from '../../src/app.js';
import { closeDB } from '../../src/config/db.js';
import { registerUser, createCompletedReview } from '../helpers.js';

afterAll(closeDB);

const createTeam = async (auth, name = 'Platform') => {
  const res = await request(app).post('/api/teams').set(auth).send({ name });
  expect(res.status).toBe(201);
  return res.body.data.team;
};

describe('team workspaces', () => {
  it('owner adds a member; shared reviews appear on the board for members only', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);
    const outsider = await registerUser(app);
    const team = await createTeam(owner.auth);
    expect(team.role).toBe('owner');

    const add = await request(app).post(`/api/teams/${team.id}/members`).set(owner.auth).send({ email: member.email });
    expect(add.status).toBe(201);
    expect(add.body.data.members).toHaveLength(2);

    const review = await createCompletedReview(app, owner.auth);
    const share = await request(app).put(`/api/reviews/${review.id}/team`).set(owner.auth).send({ teamId: team.id });
    expect(share.status).toBe(200);

    const board = await request(app).get(`/api/teams/${team.id}/reviews`).set(member.auth);
    expect(board.status).toBe(200);
    expect(board.body.data.reviews.map((r) => r.id)).toContain(review.id);

    // Members can open shared reviews but not delete them.
    const opened = await request(app).get(`/api/reviews/${review.id}`).set(member.auth);
    expect(opened.status).toBe(200);
    expect(opened.body.data.review.isOwner).toBe(false);
    expect((await request(app).delete(`/api/reviews/${review.id}`).set(member.auth)).status).toBe(404);

    // Outsiders can't even confirm the team exists.
    expect((await request(app).get(`/api/teams/${team.id}/reviews`).set(outsider.auth)).status).toBe(404);
    expect((await request(app).get(`/api/reviews/${review.id}`).set(outsider.auth)).status).toBe(404);
  });

  it('submitting directly to a team requires membership', async () => {
    const owner = await registerUser(app);
    const outsider = await registerUser(app);
    const team = await createTeam(owner.auth);
    const res = await request(app)
      .post('/api/reviews')
      .set(outsider.auth)
      .send({ title: 'x', language: 'Go', codeSnippet: 'package main\nfunc main() {}', teamId: team.id });
    expect(res.status).toBe(403);
  });

  it('enforces roles: members cannot add people, admins cannot remove admins, the last owner cannot leave', async () => {
    const owner = await registerUser(app);
    const admin = await registerUser(app);
    const member = await registerUser(app);
    const team = await createTeam(owner.auth);
    await request(app).post(`/api/teams/${team.id}/members`).set(owner.auth).send({ email: admin.email, role: 'admin' });
    await request(app).post(`/api/teams/${team.id}/members`).set(admin.auth).send({ email: member.email });

    const stranger = await registerUser(app);
    expect((await request(app).post(`/api/teams/${team.id}/members`).set(member.auth).send({ email: stranger.email })).status).toBe(403);
    expect((await request(app).post(`/api/teams/${team.id}/members`).set(admin.auth).send({ email: stranger.email, role: 'admin' })).status).toBe(403);

    expect((await request(app).delete(`/api/teams/${team.id}/members/${owner.user.id}`).set(owner.auth)).status).toBe(409);
    expect((await request(app).delete(`/api/teams/${team.id}/members/${member.user.id}`).set(admin.auth)).status).toBe(200);
    expect((await request(app).delete(`/api/teams/${team.id}`).set(admin.auth)).status).toBe(403);
    expect((await request(app).delete(`/api/teams/${team.id}`).set(owner.auth)).status).toBe(200);
  });

  it('members discuss a shared review; non-members cannot comment', async () => {
    const owner = await registerUser(app);
    const member = await registerUser(app);
    const outsider = await registerUser(app);
    const team = await createTeam(owner.auth);
    await request(app).post(`/api/teams/${team.id}/members`).set(owner.auth).send({ email: member.email });
    const review = await createCompletedReview(app, owner.auth, { teamId: team.id });

    const c = await request(app).post(`/api/reviews/${review.id}/comments`).set(member.auth).send({ body: 'Should we cache this?', line: 1 });
    expect(c.status).toBe(201);
    expect(c.body.data.comment.author.id).toBe(member.user.id);

    const list = await request(app).get(`/api/reviews/${review.id}/comments`).set(owner.auth);
    expect(list.body.data.comments).toHaveLength(1);
    expect((await request(app).post(`/api/reviews/${review.id}/comments`).set(outsider.auth).send({ body: 'hi' })).status).toBe(404);

    // The review owner may delete any comment on their review.
    expect((await request(app).delete(`/api/reviews/${review.id}/comments/${c.body.data.comment.id}`).set(owner.auth)).status).toBe(200);
  });
});
