import http from 'node:http';
import request from 'supertest';
import { io as connect } from 'socket.io-client';
import app from '../../src/app.js';
import { closeDB } from '../../src/config/db.js';
import { initSocket } from '../../src/realtime/socket.js';
import { registerUser } from '../helpers.js';

let server;
let io;
let url;

beforeAll(async () => {
  server = http.createServer(app);
  io = initSocket(server);
  await new Promise((resolve) => server.listen(0, resolve));
  url = `http://localhost:${server.address().port}`;
});

afterAll(async () => {
  io.close();
  await new Promise((resolve) => server.close(resolve));
  await closeDB();
});

const open = (token) =>
  new Promise((resolve, reject) => {
    const socket = connect(url, { auth: { token }, transports: ['websocket'], reconnection: false });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', (err) => {
      socket.close();
      reject(err);
    });
  });

describe('real-time notifications', () => {
  it('rejects sockets without a valid access token', async () => {
    await expect(open('not-a-token')).rejects.toThrow('unauthorized');
    await expect(open(undefined)).rejects.toThrow('unauthorized');
  });

  it('pushes review status changes to the owner as the worker progresses', async () => {
    const { auth, token } = await registerUser(app);
    const socket = await open(token);
    const statuses = [];
    const completed = new Promise((resolve) => {
      socket.on('review:updated', (evt) => {
        statuses.push(evt.status);
        if (evt.status === 'completed') resolve(evt);
      });
    });

    const res = await request(app)
      .post('/api/reviews')
      .set(auth)
      .send({ title: 'Live', language: 'JavaScript', codeSnippet: 'const x = () => 42; // answer' });

    const evt = await completed;
    expect(evt.id).toBe(res.body.data.review.id);
    expect(evt.score).toBe(75);
    expect(statuses).toEqual(expect.arrayContaining(['queued', 'processing', 'completed']));
    // Events never carry source code.
    expect(evt.originalCode).toBeUndefined();
    socket.close();
  });

  it("does not deliver one user's events to another", async () => {
    const alice = await registerUser(app);
    const bob = await registerUser(app);
    const bobSocket = await open(bob.token);
    const received = [];
    bobSocket.on('review:updated', (e) => received.push(e));

    const aliceSocket = await open(alice.token);
    const done = new Promise((resolve) => aliceSocket.on('review:updated', (e) => e.status === 'completed' && resolve()));
    await request(app)
      .post('/api/reviews')
      .set(alice.auth)
      .send({ title: 'Private', language: 'JavaScript', codeSnippet: 'const secret = () => 1;' });
    await done;

    expect(received).toHaveLength(0);
    aliceSocket.close();
    bobSocket.close();
  });
});
