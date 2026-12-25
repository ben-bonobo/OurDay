import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { makeHandler } from '../worker/ticks.mjs';

const sha = s => createHash('sha256').update(s).digest('hex');
const env = { REPO: 'me/ourday', TICKS_BRANCH: 'ticks', ACCESS_URL: 'https://pages.test/data/task-access.json', ALLOWED_ORIGIN: 'https://me.github.io', GITHUB_TOKEN: 'ghp_test' };

// A fake GitHub contents API with real blob-sha compare-and-set, ETags, and branch creation.
function github({ digests, denyWrites = false }) {
  const files = new Map(); let branch = false, n = 0, calls = [], down = false;
  const reply = (body, status = 200, headers = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers });
  const fetch = async (url, init = {}) => {
    calls.push([init.method || 'GET', url]);
    if (url.startsWith(env.ACCESS_URL)) return reply(digests);
    if (down) return reply({ message: 'down' }, 502);
    assert.equal(init.headers.authorization, 'Bearer ghp_test');
    if (denyWrites && (init.method || 'GET') !== 'GET') return reply({ message: 'Resource not accessible by personal access token' }, 403);
    const path = url.replace('https://api.github.com/repos/me/ourday', '');
    if (path.startsWith('/git/ref/heads/ticks')) return branch ? reply({ object: { sha: 'x' } }) : reply({}, 404);
    if (path === '/git/trees') return reply({ sha: 'tree1' }, 201);
    if (path === '/git/commits') { assert.deepEqual(JSON.parse(init.body).parents, []); return reply({ sha: 'c1' }, 201); }
    if (path === '/git/refs') { branch = true; return reply({}, 201); }
    const m = path.match(/^\/contents\/(homework\/[0-9a-f]{64}\.json)(\?ref=ticks)?$/);
    assert.ok(m, 'unexpected ' + path);
    const file = files.get(m[1]);
    if ((init.method || 'GET') === 'GET') {
      if (!branch || !file) return reply({}, 404);
      if (init.headers['if-none-match'] === '"' + file.sha + '"') return reply(null, 304);
      return reply({ sha: file.sha, content: Buffer.from(file.text).toString('base64') }, 200, { etag: '"' + file.sha + '"' });
    }
    const body = JSON.parse(init.body);
    assert.equal(body.branch, 'ticks');
    if (!branch) return reply({ message: 'Branch not found' }, 404);
    if ((file?.sha ?? null) !== (body.sha ?? null)) return reply({ message: 'sha mismatch' }, 409);
    files.set(m[1], { sha: 'blob' + (++n), text: Buffer.from(body.content, 'base64').toString() });
    return reply({}, file ? 200 : 201);
  };
  return { files, fetch, calls, get branch() { return branch; }, set down(v) { down = v; } };
}
const access = () => ({ token: randomBytes(32).toString('hex'), key: randomBytes(32).toString('base64') });
function worker(gh) {
  const handle = makeHandler({ fetch: gh.fetch });
  return async (_url, init) => handle(new Request('https://ticks.test/', { method: init.method, body: init.body }), env);
}

test('devices sync ticks through the Worker and the ticks land encrypted on the ticks branch', async () => {
  const a = access(), b = access();
  const gh = github({ digests: [sha(a.token), sha(b.token)] });
  const fetch = worker(gh);
  const start = new Function('fetch', readFileSync('public/tasks.js', 'utf8') + ';return startTaskSync')(fetch);
  const device = creds => { const storage = Object.create({ getItem(k) { return this[k]; }, setItem(k, v) { this[k] = v; }, removeItem(k) { delete this[k]; } });
    const d = {}; return Object.assign(d, start({ access: creds, kid: 'gil', storage, legacy: {}, valid: () => true, apply: s => d.state = s, status: s => d.status = s })); };
  const settled = async (...c) => { for (let i = 0; i < 300 && !c.every(x => x.status === 'ok'); i++) await new Promise(r => setTimeout(r, 5)); assert.ok(c.every(x => x.status === 'ok')); };
  const phone = device(a), parent = device(a);
  phone.change('hw-math', true); await settled(phone);
  assert.ok(gh.branch);
  await parent.sync(); assert.equal(parent.state['hw-math'].done, true);
  parent.change('hw-math', false); phone.change('hw-eng', true); await settled(parent, phone);
  await phone.sync(); await parent.sync();
  assert.equal(phone.state['hw-math'].done, false); assert.equal(parent.state['hw-eng'].done, true);
  const stored = [...gh.files.entries()];
  assert.equal(stored.length, 1);
  assert.equal(stored[0][0], `homework/${sha(a.token)}.json`);
  assert.ok(!stored[0][1].text.includes('hw-'));          // only ciphertext in git
  assert.ok(!stored[0][1].text.includes(a.token));
  const polls = gh.calls.length; await parent.sync(); await parent.sync();
  assert.ok(gh.calls.length - polls <= 2);                 // an unchanged poll is one conditional read
});

test('the Worker refuses unknown links, bad input and stale revisions, and reports storage trouble', async () => {
  const a = access();
  const gh = github({ digests: [sha(a.token)] });
  const handle = makeHandler({ fetch: gh.fetch });
  const post = async body => { const r = await handle(new Request('https://ticks.test/', { method: 'POST', body: JSON.stringify(body) }), env); return [r.status, await r.json(), r.headers.get('access-control-allow-origin')]; };
  assert.equal((await post({ token: access().token }))[0], 403);
  assert.equal((await post({ token: 'nope' }))[0], 400);
  assert.equal((await post({ token: a.token, revision: 0, payload: '<script>' }))[0], 400);
  const [s0, row0, cors] = await post({ token: a.token });
  assert.deepEqual([s0, row0, cors], [200, { revision: 0, payload: null }, 'https://me.github.io']);
  assert.deepEqual((await post({ token: a.token, revision: 0, payload: 'AAAA' }))[1], { revision: 1, payload: 'AAAA' });
  const [s1, row1] = await post({ token: a.token, revision: 0, payload: 'BBBB' });
  assert.deepEqual([s1, row1], [409, { revision: 1, payload: 'AAAA' }]);
  gh.down = true;
  const [s503, body503] = await post({ token: a.token });
  assert.deepEqual([s503, body503.why], [503, 'github read 502']);
  const ro = github({ digests: [sha(a.token)], denyWrites: true });
  const roHandle = makeHandler({ fetch: ro.fetch });
  const r = await roHandle(new Request('https://ticks.test/', { method: 'POST', body: JSON.stringify({ token: a.token, revision: 0, payload: 'AAAA' }) }), env);
  assert.deepEqual([r.status, (await r.json()).why], [503, 'github tree 403']);   // a read-only token says so
  const pre = await handle(new Request('https://ticks.test/', { method: 'OPTIONS' }), env);
  assert.equal(pre.status, 204);
  assert.equal((await handle(new Request('https://ticks.test/'), env)).status, 405);
});

test('the nightly copy reads and restores through the Worker', async () => {
  const { backupTicks } = await import('../src/homework.mts');
  const gil = access();
  const gh = github({ digests: [sha(gil.token)] });
  const stored = { v: 1, kids: { gil: { hw1: { done: true, time: 10, uid: 'a' } } } };
  const run = await backupTicks({ backup: stored, tasks: { gil }, valid: () => true, url: 'https://ticks.test/', fetch: worker(gh) });
  assert.deepEqual(run.results, { gil: 'restored' });
  const again = await backupTicks({ backup: run.backup, tasks: { gil }, valid: () => true, url: 'https://ticks.test/', fetch: worker(gh) });
  assert.deepEqual(again.results, { gil: 'unchanged' });
});

test('inbox read marks sync between parent devices through the same Worker', async () => {
  const inbox = access();
  const gh = github({ digests: [sha(inbox.token)] });
  const start = new Function('fetch', readFileSync('public/tasks.js', 'utf8') + ';return startTaskSync')(worker(gh));
  const device = legacy => { const storage = Object.create({ getItem(k) { return this[k]; }, setItem(k, v) { this[k] = v; }, removeItem(k) { delete this[k]; } });
    const d = {}; return Object.assign(d, start({ access: inbox, kid: 'inbox', storage, legacy, valid: k => k.startsWith('msg'), apply: s => d.state = s, status: s => d.status = s })); };
  const phone = device({ msg1: { at: '2026-12-24T10:00:00Z' } });   // read before this sync existed
  const laptop = device({});
  await phone.sync();
  for (let i = 0; i < 300 && phone.status !== 'ok'; i++) await new Promise(r => setTimeout(r, 5));
  await laptop.sync();
  assert.equal(laptop.state.msg1.done, true);
  laptop.change('msg1', false);
  for (let i = 0; i < 300 && laptop.status !== 'ok'; i++) await new Promise(r => setTimeout(r, 5));
  await phone.sync();
  assert.equal(phone.state.msg1.done, false);
  assert.ok(![...gh.files.values()][0].text.includes('msg1'));
});
