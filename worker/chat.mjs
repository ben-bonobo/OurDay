// OurDay teacher chat: a Cloudflare Worker that talks to Mashov's mail for the parent view.
// The Mashov login lives only in this Worker's secrets (MASHOV_USER, MASHOV_PASS; MASHOV_SEMEL var).
// The page reaches it with the parent chat token from the encrypted parent data; kid links never carry it.
// Only tokens whose SHA-256 is listed in the site's data/chat-access.json are served.
//
// Every request is a POST. JSON {token, op, ...}, or multipart (fields token, op=send, payload, files) to send.
//   threads {skip}            -> conversations, newest first (inbox and sent together)
//   thread  {cid}             -> one conversation as plain-text messages; opening an unread one marks it read in Mashov
//   file    {mid, fid, name}  -> the attachment bytes
//   teachers                  -> individual teachers (no class or parent groups)
//   send    {cid? | to, subject?, body} + files -> reply in a conversation, or a new message to one teacher
// Mashov's own web app sends the same way: save a draft, upload each file to it, then send it.
//
// Settings: ALLOWED_ORIGIN, ACCESS_URL, MASHOV_SEMEL, DEVICE_UUID (vars); MASHOV_USER, MASHOV_PASS (secrets);
// CHAT_KV (optional KV binding: keeps the Mashov session, the login back-off and the daily send count).

const B = "https://web.mashov.info/api/";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36";
export const LIMITS = { files: 5, fileBytes: 10 * 1024 * 1024, body: 4000, subject: 120, sendsPerDay: 20, downloadBytes: 25 * 1024 * 1024 };
const TYPES = /^(application\/pdf|image\/(jpeg|png|gif|webp)|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|application\/msword|text\/plain)$/;
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const sha = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const who = s => String(s || "").replace(/^[^/]*\//, "").trim();          // "מורים/נועה לוי" -> "נועה לוי"
const group = s => String(s || "").split("/")[0];
class Stop extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }

// Mashov HTML -> plain text. Quoted earlier messages (replies quote the whole thread) are dropped.
export function textOf(h) {
  const ent = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return String(h || "").replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<a\s[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, u, t) => t.replace(/<[^>]+>/g, "").trim() === u ? u : `${t} (${u})`)
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ent[e.toLowerCase()] ?? m)
    .split(/\r?\n/).map(l => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
// Plain text -> the HTML Mashov's editor makes. Everything is escaped; no markup from the page gets through.
export const htmlOf = t => String(t).trim().split(/\n{2,}/).map(p => "<p>" + p.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/\n/g, "<br>") + "</p>").join("");

function memoryStore() {
  const m = new Map();
  return { async get(k) { const v = m.get(k); return v && (!v.exp || v.exp > Date.now()) ? v.val : null; }, async put(k, val, ttl) { m.set(k, { val, exp: ttl ? Date.now() + ttl * 1000 : 0 }); } };
}
function kvStore(kv) {
  return { get: k => kv.get(k, "json"), put: (k, v, ttl) => kv.put(k, JSON.stringify(v), ttl ? { expirationTtl: Math.max(60, ttl) } : undefined) };
}

export function makeHandler({ fetch: f = fetch, now = () => Date.now(), store: given } = {}) {
  const mem = memoryStore();
  let access = { at: 0, set: null };

  async function allowed(env, token) {
    if (!access.set || now() - access.at > 60_000) {
      const r = await f(env.ACCESS_URL + "?t=" + Math.floor(now() / 60_000), { headers: { accept: "application/json" } });
      if (!r.ok) { if (access.set) return access.set.has(await sha(token)); throw new Stop(503, "access list " + r.status); }
      const list = await r.json();
      access = { at: now(), set: new Set(Array.isArray(list) ? list : []) };
    }
    return access.set.has(await sha(token));
  }

  // The session and the device key sit in the store, sealed with a key made from the Mashov password.
  async function sealKey(env) { return crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", enc.encode("ourday-chat\n" + env.MASHOV_USER + "\n" + env.MASHOV_PASS)), "AES-GCM", false, ["encrypt", "decrypt"]); }
  const loadSession = (env, st) => loadBox(env, st, "session"), saveSession = (env, st, s) => saveBox(env, st, "session", s);
  async function loadBox(env, st, name) {
    const box = await st.get(name); if (!box) return null;
    try { const iv = Uint8Array.from(atob(box.iv), c => c.charCodeAt(0)), ct = Uint8Array.from(atob(box.ct), c => c.charCodeAt(0));
      return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await sealKey(env), ct))); } catch { return null; }
  }
  async function saveBox(env, st, name, s) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKey(env), enc.encode(JSON.stringify(s))));
    const b64 = u => btoa(String.fromCharCode(...u));
    await st.put(name, { iv: b64(iv), ct: b64(ct) });
  }

  function client(s) {
    const headers = () => ({ Accept: "application/json", Origin: "https://web.mashov.info", Referer: "https://web.mashov.info/students/main", "User-Agent": UA,
      ...(Object.keys(s.cookies).length ? { Cookie: Object.entries(s.cookies).map(([k, v]) => `${k}=${v}`).join("; ") } : {}), ...(s.csrf ? { "X-Csrf-Token": s.csrf } : {}), ...(s.hdr || {}) });
    return async (method, path, body) => {
      const h = headers(); let payload;
      if (body instanceof FormData) payload = body; else if (body !== undefined) { h["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
      const r = await f(B + path, { method, headers: h, body: payload });
      for (const sc of r.headers.getSetCookie?.() || []) { const [pair] = sc.split(";"); const i = pair.indexOf("="); if (i > 0) s.cookies[pair.slice(0, i).trim()] = pair.slice(i + 1).trim(); }
      return r;
    };
  }

  async function login(env, st, old) {
    const lock = await st.get("lock");
    if (lock && lock > now()) throw new Stop(503, "login paused");
    const d = new Date(now()), year = d.getUTCMonth() + 1 >= 9 ? d.getUTCFullYear() + 1 : d.getUTCFullYear();
    // The device (its id and Mashov's device key) outlives the session, so Mashov sees one known device, not a new one each login.
    const dev = (await loadBox(env, st, "device")) || {};
    // "chrome", as Mashov's own website sends from Chrome; a random id reads as a new device (and a mail) each sign-in.
    const uuid = env.DEVICE_UUID || "chrome";
    const s = { cookies: {}, csrf: "", year, deviceUuid: uuid, ...(dev.pass ? { hdr: { devicePass: JSON.stringify(dev.pass) } } : {}) };
    const r = await client(s)("POST", "login", { semel: Number(env.MASHOV_SEMEL), year, username: env.MASHOV_USER, password: env.MASHOV_PASS,
      IsBiometric: false, appName: "info.mashov.students", apiVersion: "4.20250101", appVersion: "4.20250101", appBuild: "4.20250101",
      deviceUuid: uuid, devicePlatform: "chrome", deviceManufacturer: "win", deviceModel: "desktop", deviceVersion: "120" });
    delete s.hdr;
    if (r.status !== 200) {
      // A refused login waits an hour before the next try, so a wrong password can't lock the Mashov account.
      if (r.status === 401 || r.status === 403 || r.headers.get("reason") === "changepass") await st.put("lock", now() + 3600_000, 3600);
      throw new Stop(502, "mashov login " + r.status);
    }
    s.csrf = r.headers.get("x-csrf-token") || "";
    let pass = dev.pass; const dp = r.headers.get("devicepass");
    if (dp && dp.length > 4) { try { pass = JSON.parse(dp); } catch {} }
    if (uuid !== dev.uuid || JSON.stringify(pass) !== JSON.stringify(dev.pass)) await saveBox(env, st, "device", { uuid, ...(pass ? { pass } : {}) });
    const j = await r.json().catch(() => ({}));
    s.me = j?.credential?.userId || null;
    await saveSession(env, st, s);
    return s;
  }

  // A Mashov call with the saved session; logs in once again when Mashov says the session ended.
  async function mashov(env, st, method, path, body) {
    let s = await loadSession(env, st), fresh = false;
    if (!s) { s = await login(env, st); fresh = true; }
    const before = JSON.stringify(s.cookies);
    let r = await client(s)(method, path, body);
    if ((r.status === 401 || r.status === 403) && !fresh) { s = await login(env, st, s); r = await client(s)(method, path, body); }
    else if (JSON.stringify(s.cookies) !== before) await saveSession(env, st, s);     // KV writes only when Mashov renewed a cookie
    return { r, me: s.me };
  }
  const json = async (env, st, method, path, body) => {
    const { r, me } = await mashov(env, st, method, path, body);
    if (!r.ok) throw new Stop(502, `mashov ${method} ${path.split("/").slice(0, 2).join("/")} ${r.status}`);
    return { j: await r.json().catch(() => null), me };
  };

  const brief = (c, me) => {
    const m = (c.messages || [])[0] || {};
    return { cid: c.conversationId, subject: String(c.subject || "").trim(), at: c.sendTime, unread: !!c.isNew, files: !!c.hasAttachments,
      noReply: !!c.preventReply, from: who(m.senderName), mine: !!me && m.senderId === me };
  };

  async function teachers(env, st) {
    const cached = await st.get("teachers");
    if (cached && cached.at > now() - 12 * 3600_000) return cached.list;
    const { j } = await json(env, st, "GET", "mail/recipients");
    const list = (Array.isArray(j) ? j : []).filter(r => group(r.displayName) === "מורים" && r.valueType === "User" && r.targetType === "User" && !r.isGroup)
      .map(r => ({ id: String(r.value), name: who(r.displayName), subject: String(r.comment || "").trim(), raw: r }))
      .sort((a, b) => a.name.localeCompare(b.name, "he"));
    await st.put("teachers", { at: now(), list }, 13 * 3600);
    return list;
  }

  async function send(env, st, form) {
    let p; try { p = JSON.parse(String(form.get("payload") || "")); } catch { throw new Stop(400, "bad payload"); }
    const body = String(p.body || "").trim(), files = form.getAll("files").filter(x => typeof x === "object");
    if (!body && !files.length) throw new Stop(400, "empty");
    if (body.length > LIMITS.body) throw new Stop(413, "too long");
    if (files.length > LIMITS.files) throw new Stop(413, "too many files");
    for (const x of files) if (x.size > LIMITS.fileBytes || !TYPES.test(x.type || "")) throw new Stop(415, "file not allowed");
    const day = new Date(now() + 2 * 3600_000).toISOString().slice(0, 10), count = (await st.get("sends:" + day)) || 0;
    if (count >= LIMITS.sendsPerDay) throw new Stop(429, "daily limit");

    let draft, me;
    if (p.cid) {
      // Reply: to the last person in the conversation who isn't us, the way Mashov's reply button does.
      const got = await json(env, st, "GET", "mail/conversations/" + encodeURIComponent(p.cid)); me = got.me;
      const c = got.j || {};
      if (!me) throw new Stop(503, "unknown sender");
      if (c.preventReply) throw new Stop(403, "replies closed");
      const last = [...(c.messages || [])].reverse().find(m => m.senderId && m.senderId !== me && !m.preventReply);
      if (!last) throw new Stop(403, "no one to reply to");
      draft = { subject: c.subject, body: htmlOf(body), conversationId: c.conversationId, isNew: true, isDeleted: false, cc: [], bcc: [],
        recipients: [{ displayName: last.senderName, targetType: "User", value: last.senderId, valueType: "User" }] };
    } else {
      const t = (await teachers(env, st)).find(x => x.id === String(p.to || ""));
      if (!t) throw new Stop(403, "not a teacher");
      const subject = String(p.subject || "").trim().slice(0, LIMITS.subject) || body.split("\n")[0].slice(0, 60) || "הודעה";
      draft = { subject, body: htmlOf(body), isNew: true, isDeleted: false, cc: [], bcc: [], recipients: [{ ...t.raw }] };
    }
    const path = "mail/conversations" + (draft.conversationId ? "/" + encodeURIComponent(draft.conversationId) : "") + "/draft";
    const saved = (await json(env, st, "PUT", path, draft)).j;
    if (!saved?.messageId) throw new Stop(502, "mashov draft without id");
    const mid = encodeURIComponent(saved.messageId);
    try {
      const uploaded = [];
      for (const x of files) {
        const fd = new FormData(); fd.append("fileUpload", x, x.name || "file");
        const r = await json(env, st, "POST", `mail/messages/${mid}/files`, fd);
        uploaded.push(...(Array.isArray(r.j) ? r.j : r.j ? [r.j] : []));
      }
      const msg = { ...saved, ...draft, messageId: saved.messageId, conversationId: saved.conversationId || draft.conversationId,
        files: [...(saved.files || []), ...uploaded], sendOnBehalf: false, sendViaEmail: false, sendViaSms: false };
      delete msg.sendTime;
      const sent = (await json(env, st, "POST", `mail/messages/${mid}`, msg)).j || {};
      await st.put("sends:" + day, count + 1, 2 * 86400);
      return { ok: true, cid: sent.conversationId || msg.conversationId, mid: saved.messageId };
    } catch (e) {
      // Nothing went out: remove the half-made draft so it doesn't sit in Mashov's drafts.
      await mashov(env, st, "DELETE", `mail/messages/${mid}`).catch(() => {});
      throw e;
    }
  }

  return async function handle(request, env) {
    const st = given || (env.CHAT_KV ? kvStore(env.CHAT_KV) : mem);
    const origin = env.ALLOWED_ORIGIN || "*";
    const cors = { "access-control-allow-origin": origin, "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type",
      "access-control-expose-headers": "content-disposition", "access-control-max-age": "86400", vary: "origin" };
    const out = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return out({ error: "use POST" }, 405);
    if (env.ALLOWED_ORIGIN && request.headers.get("origin") && request.headers.get("origin") !== env.ALLOWED_ORIGIN) return out({ error: "origin" }, 403);
    try {
      const multipart = (request.headers.get("content-type") || "").startsWith("multipart/form-data");
      if (multipart && Number(request.headers.get("content-length") || 0) > LIMITS.files * LIMITS.fileBytes + 64 * 1024) throw new Stop(413, "too big");
      let msg, form = null;
      if (multipart) { form = await request.formData(); msg = { token: form.get("token"), op: form.get("op") }; }
      else { try { msg = JSON.parse(await request.text()); } catch { throw new Stop(400, "bad json"); } }
      const { token, op } = msg || {};
      if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) throw new Stop(400, "bad token");
      if (!(await allowed(env, token))) throw new Stop(403, "unknown token");
      if (!env.MASHOV_USER || !env.MASHOV_PASS || !env.MASHOV_SEMEL) throw new Stop(503, "no mashov login");

      if (op === "threads") {
        // Inbox and sent page separately: the merged list's length is no offset into either folder.
        const at = v => Math.max(0, Math.min(2000, Number(v) || 0));
        const page = { inbox: at(msg.inboxSkip ?? msg.skip), sent: at(msg.sentSkip ?? msg.skip) };
        const inbox = await json(env, st, "GET", `mail/inbox/conversations?skip=${page.inbox}&take=40`);   // one after the other: one login at most
        const sent = await json(env, st, "GET", `mail/sent/conversations?skip=${page.sent}&take=40`);
        const ib = Array.isArray(inbox.j) ? inbox.j : [], sb = Array.isArray(sent.j) ? sent.j : [];
        const byId = new Map();
        for (const c of [...sb, ...ib]) { const b = brief(c, inbox.me); const o = byId.get(b.cid);
          byId.set(b.cid, { ...(!o || String(b.at) > String(o.at) ? b : o), unread: b.unread || !!o?.unread }); }
        return out({ threads: [...byId.values()].sort((a, b) => String(b.at).localeCompare(String(a.at))),
          more: ib.length === 40 || sb.length === 40, next: { inbox: page.inbox + ib.length, sent: page.sent + sb.length } });
      }
      if (op === "thread") {
        if (typeof msg.cid !== "string" || !msg.cid) throw new Stop(400, "bad cid");
        const { j, me } = await json(env, st, "GET", "mail/conversations/" + encodeURIComponent(msg.cid));
        const c = j || {};
        const messages = (c.messages || []).filter(m => !m.isDeleted).map(m => ({
          mid: m.messageId, at: m.sendTime, from: who(m.senderName), role: group(m.senderName), mine: !!me && m.senderId === me,
          text: textOf(m.body), files: (m.files || []).map(x => ({ fid: x.fileId, name: String(x.fileName || "file") })),
          to: (m.recipients || []).map(r => who(r.displayName)).slice(0, 5) }))
          .sort((a, b) => String(a.at).localeCompare(String(b.at)));
        const canReply = !c.preventReply && messages.some(m => !m.mine);
        return out({ cid: c.conversationId, subject: String(c.subject || "").trim(), canReply, messages });
      }
      if (op === "file") {
        const ok = v => typeof v === "string" || typeof v === "number";
        if (!ok(msg.mid) || !ok(msg.fid) || typeof msg.name !== "string") throw new Stop(400, "bad file");
        const { r } = await mashov(env, st, "GET", `mail/messages/${encodeURIComponent(msg.mid)}/files/${encodeURIComponent(msg.fid)}/download/${encodeURIComponent(msg.name)}`);
        if (!r.ok) throw new Stop(502, "mashov file " + r.status);
        if (Number(r.headers.get("content-length") || 0) > LIMITS.downloadBytes) throw new Stop(413, "file too big");
        return new Response(r.body, { headers: { ...cors, "content-type": r.headers.get("content-type") || "application/octet-stream", "cache-control": "no-store",
          "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(msg.name) } });
      }
      if (op === "teachers") return out({ teachers: (await teachers(env, st)).map(({ id, name, subject }) => ({ id, name, subject })) });
      if (op === "send") { if (!form) throw new Stop(400, "send is multipart"); return out(await send(env, st, form)); }
      throw new Stop(400, "unknown op");
    } catch (e) {
      // A short code and a status only; never a token, a name or message text.
      const status = e instanceof Stop ? e.status : 500;
      const code = String(e?.code || e?.message || "error").replace(/[^a-z0-9 ./-]/gi, "").slice(0, 60);
      if (status >= 500) console.error("ourday-chat: " + code);
      return out({ error: code }, status);
    }
  };
}

const handle = makeHandler();
export default { fetch: (request, env) => handle(request, env) };
