import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { makeHandler, textOf, htmlOf, LIMITS } from '../worker/chat.mjs';

const sha = s => createHash('sha256').update(s).digest('hex');
const TOKEN = randomBytes(32).toString('hex');
const ME = 'me-uuid', T1 = 'teacher-1', T2 = 'teacher-2';
const env = { ALLOWED_ORIGIN: 'https://me.github.io', ACCESS_URL: 'https://pages.test/data/chat-access.json', MASHOV_SEMEL: '123', MASHOV_USER: 'u', MASHOV_PASS: 'p', DEVICE_UUID: 'dev' };

// A fake Mashov mail API: login, inbox/sent lists, conversations, recipients, drafts, uploads and sends.
function mashov({ loginStatus = 200, failUpload = false } = {}) {
  const calls = [], drafts = new Map(), sent = [];
  let logins = 0, session = 0, n = 0; const passes = [];
  const reply = (body, status = 200, headers = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers });
  const conv = {
    c1: { conversationId: 'c1', subject: 'סיור', isNew: false, preventReply: false, hasAttachments: true, sendTime: '2026-12-24T08:12:00',
      messages: [
        { messageId: 'm1', senderId: T1, senderName: 'מורים/נועה לוי', sendTime: '2026-12-24T08:12:00', body: '<p>שלום &amp; ברוכים</p><p>שורה<br>שנייה</p>', files: [{ fileId: 'f1', fileName: 'אישור.pdf' }], recipients: [{ displayName: 'הורים/בן' }] },
        { messageId: 'm2', senderId: ME, senderName: 'הורים/בן', sendTime: '2026-12-24T09:41:00', body: '<p>תודה</p><blockquote><p>שלום ציטוט</p></blockquote>', files: [] }] },
    c2: { conversationId: 'c2', subject: 'הודעה לכל השכבה', preventReply: true, messages: [{ messageId: 'm3', senderId: T2, senderName: 'מורים/אבי', sendTime: '2026-12-20T10:00:00', body: 'x', preventReply: true }] },
  };
  const fetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push([method, url.replace('https://web.mashov.info/api/', '')]);
    if (url.startsWith(env.ACCESS_URL)) return reply([sha(TOKEN)]);
    const path = url.replace('https://web.mashov.info/api/', '');
    if (path === 'login') {
      logins++; passes.push(new Headers(init.headers).get('devicePass'));
      if (loginStatus !== 200) return reply({}, loginStatus);
      assert.equal(JSON.parse(init.body).deviceUuid, 'dev');
      session++;
      return reply({ credential: { userId: ME } }, 200, { 'x-csrf-token': 'csrf', 'set-cookie': `MashovAuthToken=s${session}; path=/`, devicepass: JSON.stringify({ k: 'device-key-1' }) });
    }
    if (!String(init.headers.Cookie || '').includes(`MashovAuthToken=s${session}`)) return reply({}, 401);
    if (path.startsWith('mail/inbox/conversations')) return reply([{ ...conv.c1, isNew: true, messages: [conv.c1.messages[0]] }, { ...conv.c2, sendTime: '2026-12-20T10:00:00' }]);
    if (path.startsWith('mail/sent/conversations')) return reply([{ ...conv.c1, sendTime: '2026-12-24T09:41:00', messages: [conv.c1.messages[1]] }]);
    if (path === 'mail/recipients') return reply([
      { value: T1, valueType: 'User', targetType: 'User', displayName: 'מורים/נועה לוי', comment: 'מחנכת' },
      { value: T2, valueType: 'User', targetType: 'User', displayName: 'מורים/אבי שרון' },
      { value: 'cls', valueType: 'User', targetType: 'User', displayName: 'כיתה/ו/2/כל ההורים' },
      { value: 'par', valueType: 'User', targetType: 'User', displayName: 'הורים/מישהו' }]);
    let m;
    if ((m = path.match(/^mail\/conversations\/(c\d)$/))) return reply(conv[m[1]]);
    if ((m = path.match(/^mail\/conversations(?:\/(c\d))?\/draft$/)) && method === 'PUT') {
      const d = JSON.parse(init.body); const id = 'd' + (++n);
      drafts.set(id, { ...d, files: [] });
      return reply({ ...d, messageId: id, conversationId: m[1] || 'new-' + id, senderId: ME, senderName: 'הורים/בן' });
    }
    if ((m = path.match(/^mail\/messages\/(d\d+)\/files$/)) && method === 'POST') {
      if (failUpload) return reply({}, 500);
      const file = init.body.get('fileUpload'); assert.ok(file && file.size);
      const f = { fileId: 'u' + (++n), fileName: file.name }; drafts.get(m[1]).files.push(f); return reply([f]);
    }
    if ((m = path.match(/^mail\/messages\/(d\d+)$/)) && method === 'POST') { sent.push(JSON.parse(init.body)); return reply({ conversationId: JSON.parse(init.body).conversationId }); }
    if ((m = path.match(/^mail\/messages\/(d\d+)$/)) && method === 'DELETE') { drafts.delete(m[1]); return reply({}); }
    if ((m = path.match(/^mail\/messages\/(m\d)\/files\/(f\d)\/download\/(.+)$/))) return new Response('PDFDATA', { headers: { 'content-type': 'application/pdf', 'content-length': '7' } });
    throw new Error('unexpected ' + method + ' ' + path);
  };
  return { fetch, calls, drafts, sent, passes, get logins() { return logins; }, expire() { session++; } };
}
function worker(m, opts = {}) {
  const handle = makeHandler({ fetch: m.fetch, ...opts });
  const call = async (body, headers = {}) => {
    const r = await handle(new Request('https://chat.test/', { method: 'POST', body: body instanceof FormData ? body : JSON.stringify(body), headers: { origin: env.ALLOWED_ORIGIN, ...headers } }), env);
    const type = r.headers.get('content-type') || '';
    return { status: r.status, body: type.includes('json') ? await r.json() : await r.text(), headers: r.headers };
  };
  const send = (payload, files = []) => { const fd = new FormData(); fd.append('token', TOKEN); fd.append('op', 'send'); fd.append('payload', JSON.stringify(payload)); for (const f of files) fd.append('files', f); return call(fd); };
  return { call, send };
}
const pdf = (name = 'צילום.pdf', size = 10) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });

test('only the parent chat token is served; nothing reaches Mashov without it', async () => {
  const m = mashov(), w = worker(m);
  assert.equal((await w.call({ token: 'a'.repeat(64), op: 'threads' })).status, 403);
  assert.equal((await w.call({ token: 'nope', op: 'threads' })).status, 400);
  assert.equal((await w.call({ token: TOKEN, op: 'threads' }, { origin: 'https://evil.test' })).status, 403);
  assert.ok(!m.calls.some(([, p]) => !p.startsWith('https://pages.test')));
});

test('threads merge inbox and sent, newest first, with one login', async () => {
  const m = mashov(), w = worker(m);
  const r = await w.call({ token: TOKEN, op: 'threads' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.threads.map(t => t.cid), ['c1', 'c2']);
  assert.equal(r.body.threads[0].mine, true);       // the newest message in c1 is ours
  assert.equal(r.body.threads[0].unread, true);     // unread in the inbox stays unread after merging
  assert.equal(r.body.threads[1].noReply, true);
  await w.call({ token: TOKEN, op: 'threads' });
  assert.equal(m.logins, 1);
  assert.deepEqual(r.body.next, { inbox: 2, sent: 1 });           // each folder pages on its own
  await w.call({ token: TOKEN, op: 'threads', inboxSkip: 2, sentSkip: 1 });
  assert.ok(m.calls.some(c => c[1] === 'mail/inbox/conversations?skip=2&take=40'));
  assert.ok(m.calls.some(c => c[1] === 'mail/sent/conversations?skip=1&take=40'));
});

test('a conversation comes back as plain text, quotes dropped, files listed', async () => {
  const w = worker(mashov());
  const r = await w.call({ token: TOKEN, op: 'thread', cid: 'c1' });
  assert.equal(r.body.canReply, true);
  assert.equal(r.body.messages[0].text, 'שלום & ברוכים\nשורה\nשנייה');
  assert.equal(r.body.messages[0].from, 'נועה לוי');
  assert.equal(r.body.messages[1].text, 'תודה');
  assert.equal(r.body.messages[1].mine, true);
  assert.deepEqual(r.body.messages[0].files, [{ fid: 'f1', name: 'אישור.pdf' }]);
  assert.equal((await w.call({ token: TOKEN, op: 'thread', cid: 'c2' })).body.canReply, false);
});

test('attachments stream through', async () => {
  const w = worker(mashov());
  const r = await w.call({ token: TOKEN, op: 'file', mid: 'm1', fid: 'f1', name: 'אישור.pdf' });
  assert.equal(r.status, 200); assert.equal(r.body, 'PDFDATA');
  assert.equal(r.headers.get('content-type'), 'application/pdf');
});

test('the teacher list holds individual teachers only', async () => {
  const w = worker(mashov());
  const r = await w.call({ token: TOKEN, op: 'teachers' });
  assert.deepEqual(r.body.teachers.map(t => t.id).sort(), [T1, T2]);
  assert.equal(r.body.teachers.find(t => t.id === T1).subject, 'מחנכת');
});

test('a new message goes the way Mashov sends: draft, upload each file, then send', async () => {
  const m = mashov(), w = worker(m);
  const r = await w.send({ to: T1, body: 'שלום <b>נועה</b>\nשורה' }, [pdf('a.pdf'), pdf('b.pdf')]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const ops = m.calls.map(c => c.join(' ')).filter(c => /draft|messages/.test(c));
  assert.deepEqual(ops, ['PUT mail/conversations/draft', 'POST mail/messages/d1/files', 'POST mail/messages/d1/files', 'POST mail/messages/d1']);
  const out = m.sent[0];
  assert.deepEqual(out.recipients.map(x => x.value), [T1]);
  assert.equal(out.body, '<p>שלום &lt;b&gt;נועה&lt;/b&gt;<br>שורה</p>');
  assert.equal(out.files.length, 2);
  assert.equal(out.sendViaSms, false);
});

test('a reply goes to the last other person in the conversation', async () => {
  const m = mashov(), w = worker(m);
  const r = await w.send({ cid: 'c1', body: 'מעולה' });
  assert.equal(r.status, 200);
  assert.ok(m.calls.some(c => c.join(' ') === 'PUT mail/conversations/c1/draft'));
  assert.deepEqual(m.sent[0].recipients.map(x => x.value), [T1]);
  assert.equal(m.sent[0].conversationId, 'c1');
});

test('refused sends never create a draft', async () => {
  const m = mashov(), w = worker(m);
  assert.equal((await w.send({ to: 'cls', body: 'לכל ההורים' })).status, 403);              // a class group is not a teacher
  assert.equal((await w.send({ to: 'par', body: 'x' })).status, 403);
  assert.equal((await w.send({ cid: 'c2', body: 'x' })).status, 403);                        // replies closed
  assert.equal((await w.send({ to: T1, body: 'x'.repeat(LIMITS.body + 1) })).status, 413);
  assert.equal((await w.send({ to: T1, body: 'x' }, [new File(['x'], 'a.exe', { type: 'application/x-msdownload' })])).status, 415);
  assert.equal((await w.send({ to: T1, body: 'x' }, Array.from({ length: LIMITS.files + 1 }, () => pdf()))).status, 413);
  assert.equal((await w.send({ to: T1, body: '' })).status, 400);
  assert.ok(!m.calls.some(([, p]) => p.includes('draft')));
});

test('a failed upload removes the draft and sends nothing', async () => {
  const m = mashov({ failUpload: true }), w = worker(m);
  const r = await w.send({ to: T1, body: 'x' }, [pdf()]);
  assert.equal(r.status, 502);
  assert.equal(m.sent.length, 0);
  assert.equal(m.drafts.size, 0);
});

test('at most 20 sends a day', async () => {
  const m = mashov(), w = worker(m);
  for (let i = 0; i < LIMITS.sendsPerDay; i++) assert.equal((await w.send({ to: T1, body: 'x' + i })).status, 200);
  assert.equal((await w.send({ to: T1, body: 'one more' })).status, 429);
  assert.equal(m.sent.length, LIMITS.sendsPerDay);
});

test('an ended session logs in again once; a refused login pauses logins for an hour', async () => {
  const m = mashov(), w = worker(m);
  await w.call({ token: TOKEN, op: 'teachers' });
  m.expire();
  assert.equal((await w.call({ token: TOKEN, op: 'thread', cid: 'c1' })).status, 200);
  assert.equal(m.logins, 2);
  assert.deepEqual(m.passes, [null, JSON.stringify({ k: 'device-key-1' })]);   // Mashov's device key goes back on the next login

  let t = Date.now();
  const bad = mashov({ loginStatus: 401 }), wb = worker(bad, { now: () => t });
  assert.equal((await wb.call({ token: TOKEN, op: 'threads' })).status, 502);
  assert.equal((await wb.call({ token: TOKEN, op: 'threads' })).status, 503);
  assert.equal(bad.logins, 1);
  t += 3601_000;
  await wb.call({ token: TOKEN, op: 'threads' });
  assert.equal(bad.logins, 2);
});

test('text helpers escape what goes out and strip what comes in', () => {
  assert.equal(htmlOf('a & b\n\n<script>'), '<p>a &amp; b</p><p>&lt;script&gt;</p>');
  assert.equal(textOf('<p>see <a href="https://x.test/a">the form</a></p><img src=x onerror=alert(1)>'), 'see the form (https://x.test/a)');
});
