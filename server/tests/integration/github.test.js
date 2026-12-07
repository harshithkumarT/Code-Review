import { jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import app from '../../src/app.js';
import { query, closeDB } from '../../src/config/db.js';
import { hmacSha256Hex } from '../../src/lib/crypto.js';
import { registerUser, waitFor } from '../helpers.js';

afterAll(closeDB);

const realFetch = globalThis.fetch;
let githubCalls;

/** Stub only GitHub API traffic; everything else (supertest) uses the real fetch. */
const stubGithub = (routes) => {
  githubCalls = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://api.github.test')) return realFetch(url, init);
    const path = u.replace('https://api.github.test', '');
    githubCalls.push({ method: init.method || 'GET', path, body: init.body ? JSON.parse(init.body) : undefined });
    const handler = Object.entries(routes).find(([pattern]) => new RegExp(pattern).test(`${init.method || 'GET'} ${path}`));
    if (!handler) return new Response('not found', { status: 404 });
    const [status, body] = handler[1];
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  });
};

afterEach(() => jest.restoreAllMocks());

const connect = async (auth, fullName) => {
  stubGithub({ [`GET /repos/${fullName}$`]: [200, { full_name: fullName }] });
  const res = await request(app)
    .post('/api/integrations/github/repositories')
    .set(auth)
    .send({ fullName, accessToken: 'github_pat_' + 'x'.repeat(30) });
  expect(res.status).toBe(201);
  return res.body.data;
};

const deliver = (secret, payload, { event = 'pull_request', deliveryId = randomUUID(), signature } = {}) => {
  const raw = JSON.stringify(payload);
  return request(app)
    .post('/api/integrations/github/webhook')
    .set('Content-Type', 'application/json')
    .set('X-GitHub-Event', event)
    .set('X-GitHub-Delivery', deliveryId)
    .set('X-Hub-Signature-256', signature ?? `sha256=${hmacSha256Hex(secret, raw)}`)
    .send(raw);
};

const prPayload = (fullName, action = 'opened', extra = {}) => ({
  action,
  repository: { full_name: fullName },
  pull_request: { number: 7, title: 'Add login', html_url: 'https://github.test/pr/7', draft: false, head: { sha: 'abc123' }, ...extra },
});

describe('GitHub integration', () => {
  it('connects a repository after verifying access and never returns the token', async () => {
    const { auth } = await registerUser(app);
    const fullName = `acme/repo-${Date.now()}`;
    const data = await connect(auth, fullName);
    expect(data.webhook.secret).toHaveLength(43);
    expect(JSON.stringify(data.repository)).not.toMatch(/github_pat_/);

    const { rows } = await query('SELECT access_token_enc FROM github_repositories WHERE full_name = $1', [fullName]);
    expect(rows[0].access_token_enc).not.toMatch(/github_pat_/); // encrypted at rest
  });

  it('rejects tokens that cannot see the repository', async () => {
    const { auth } = await registerUser(app);
    stubGithub({});
    const res = await request(app)
      .post('/api/integrations/github/repositories')
      .set(auth)
      .send({ fullName: 'acme/private', accessToken: 'github_pat_' + 'x'.repeat(30) });
    expect(res.status).toBe(400);
  });

  it('rejects webhooks with a bad signature', async () => {
    const { auth } = await registerUser(app);
    const fullName = `acme/sig-${Date.now()}`;
    await connect(auth, fullName);
    const res = await deliver('wrong-secret', prPayload(fullName));
    expect(res.status).toBe(401);
  });

  it('ignores drafts and irrelevant actions, and de-duplicates redeliveries', async () => {
    const { auth } = await registerUser(app);
    const fullName = `acme/dedupe-${Date.now()}`;
    const { webhook } = await connect(auth, fullName);

    expect((await deliver(webhook.secret, {}, { event: 'ping' })).status).toBe(404); // unknown repository
    expect((await deliver(webhook.secret, { zen: 'hi', repository: { full_name: fullName } }, { event: 'ping' })).body.status).toBe('pong');
    expect((await deliver(webhook.secret, prPayload(fullName, 'closed'))).body.status).toBe('ignored');
    expect((await deliver(webhook.secret, prPayload(fullName, 'opened', { draft: true }))).body.status).toBe('ignored');

    const deliveryId = randomUUID();
    stubGithub({ 'GET /repos/.*/pulls/7/files': [200, []] });
    expect((await deliver(webhook.secret, prPayload(fullName), { deliveryId })).body.status).toBe('queued');
    expect((await deliver(webhook.secret, prPayload(fullName), { deliveryId })).body.status).toBe('duplicate');
  });

  it('reviews the PR diff and posts a summary review back to GitHub', async () => {
    const { auth, user } = await registerUser(app);
    const fullName = `acme/e2e-${Date.now()}`;
    const { webhook } = await connect(auth, fullName);

    stubGithub({
      'GET /repos/.*/pulls/7/files': [
        200,
        [
          { filename: 'src/login.js', status: 'modified', changes: 12, patch: '@@ -1,2 +1,3 @@\n-const a = 1;\n+const a = 2;\n+login(user);' },
          { filename: 'README.md', status: 'modified', changes: 2, patch: '+docs' },
          { filename: 'old.js', status: 'removed', changes: 5 },
        ],
      ],
      'POST /repos/.*/pulls/7/reviews': [200, { id: 1 }],
    });

    const deliveryId = randomUUID();
    expect((await deliver(webhook.secret, prPayload(fullName), { deliveryId })).status).toBe(202);

    const posted = await waitFor(() => githubCalls.find((c) => c.method === 'POST'));
    expect(posted.body.event).toBe('COMMENT');
    expect(posted.body.commit_id).toBe('abc123');
    expect(posted.body.body).toMatch(/AI Code Review — score \*\*75\/100\*\*/);
    expect(posted.body.body).toMatch(/src\/login\.js/);
    expect(posted.body.body).not.toMatch(/README/); // non-code files are skipped

    const { rows } = await query(
      `SELECT status, source, source_metadata FROM code_reviews WHERE user_id = $1 AND source = 'github'`,
      [user.id]
    );
    expect(rows[0].status).toBe('completed');
    expect(rows[0].source_metadata.prNumber).toBe(7);
    await waitFor(async () => {
      const d = await query('SELECT status FROM github_webhook_deliveries WHERE delivery_id = $1', [deliveryId]);
      return d.rows[0]?.status === 'completed';
    });
  });
});
