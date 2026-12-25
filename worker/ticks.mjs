// OurDay homework ticks: a tiny Cloudflare Worker that keeps each child's encrypted tick list in git.
// Devices speak the same protocol as public/tasks.js always did:
//   POST {token}                      -> {revision, payload}
//   POST {token, revision, payload}   -> the new row, or 409 with the current row if another device wrote first
// The Worker never sees readable ticks: payload is AES-GCM ciphertext made on the device with the child's key.
// It accepts only tokens whose SHA-256 is listed in the site's data/task-access.json, and stores each
// channel as homework/<sha256(token)>.json on the TICKS_BRANCH of REPO, using a repo-scoped GITHUB_TOKEN.
//
// Settings (Worker variables): REPO "owner/name", TICKS_BRANCH (default "ticks"), ACCESS_URL (task-access.json
// on Pages), ALLOWED_ORIGIN (the Pages origin). Secret: GITHUB_TOKEN (fine-grained, Contents read/write, this repo).

const MAX_PAYLOAD = 256 * 1024;
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const b64 = str => { const u = enc.encode(str); let out = ""; for (let i = 0; i < u.length; i += 0x8000) out += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(out); };
const unb64 = str => new TextDecoder().decode(Uint8Array.from(atob(str.replace(/\s/g, "")), c => c.charCodeAt(0)));

export function makeHandler({ fetch: f = fetch, now = () => Date.now() } = {}) {
  let access = { at: 0, set: null };
  const seen = new Map();   // file -> {etag, row, sha}: a 304 reply doesn't count against GitHub's rate limit

  async function allowed(env, digest) {
    if (!access.set || now() - access.at > 60_000) {
      const r = await f(env.ACCESS_URL + "?t=" + Math.floor(now() / 60_000), { headers: { accept: "application/json" } });
      if (!r.ok) { if (access.set) return access.set.has(digest); throw new Error("access list " + r.status); }
      const list = await r.json();
      access = { at: now(), set: new Set(Array.isArray(list) ? list : []) };
    }
    return access.set.has(digest);
  }

  function gh(env, path, init = {}) {
    return f("https://api.github.com/repos/" + env.REPO + path, {
      ...init,
      headers: { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28", "user-agent": "ourday-ticks", ...(init.headers || {}) },
    });
  }
  const branch = env => env.TICKS_BRANCH || "ticks";

  async function read(env, file) {
    const last = seen.get(file);
    const r = await gh(env, `/contents/${file}?ref=${encodeURIComponent(branch(env))}`, last ? { headers: { "if-none-match": last.etag } } : {});
    if (r.status === 304 && last) return last;
    if (r.status === 404) { seen.delete(file); return { row: { revision: 0, payload: null }, sha: null }; }
    if (!r.ok) throw new Error("github read " + r.status);
    const body = await r.json();
    const row = JSON.parse(unb64(body.content));
    const got = { row: { revision: row.revision, payload: row.payload }, sha: body.sha };
    const etag = r.headers.get("etag");
    if (etag) seen.set(file, { ...got, etag }); else seen.delete(file);
    return got;
  }

  async function ensureBranch(env) {
    const r = await gh(env, `/git/ref/heads/${encodeURIComponent(branch(env))}`);
    if (r.ok) return;
    if (r.status !== 404) throw new Error("github ref " + r.status);
    // Start the ticks branch from an empty commit, so it holds only tick files.
    const step = async (what, path, body) => {
      const res = await gh(env, path, { method: "POST", body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`github ${what} ${res.status}`);
      return res.json();
    };
    const tree = await step("tree", "/git/trees", { tree: [{ path: "README.md", mode: "100644", type: "blob",
      content: "Encrypted homework ticks written by the OurDay Worker. Nothing here is readable without the child links.\n" }] });
    const commit = await step("commit", "/git/commits", { message: "Start the ticks branch", tree: tree.sha, parents: [] });
    const made = await gh(env, "/git/refs", { method: "POST", body: JSON.stringify({ ref: "refs/heads/" + branch(env), sha: commit.sha }) });
    if (!made.ok && made.status !== 422) throw new Error("github branch " + made.status);
  }

  async function write(env, file, sha, row) {
    const body = JSON.stringify({ message: "Homework ticks", branch: branch(env), content: b64(JSON.stringify(row) + "\n"), ...(sha ? { sha } : {}) });
    if (!sha) await ensureBranch(env);   // a child's first tick; also starts the branch on the very first one
    const r = await gh(env, `/contents/${file}`, { method: "PUT", body });
    seen.delete(file);
    if (r.status === 409 || r.status === 422) return false;   // someone else changed the file first
    if (!r.ok) throw new Error("github write " + r.status);
    return true;
  }

  return async function handle(request, env) {
    const origin = env.ALLOWED_ORIGIN || "*";
    const cors = { "access-control-allow-origin": origin, "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type", "access-control-max-age": "86400", vary: "origin" };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" } });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return json({ error: "use POST" }, 405);
    let msg;
    try { msg = JSON.parse(await request.text()); } catch { return json({ error: "bad json" }, 400); }
    const { token, revision, payload } = msg || {};
    if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return json({ error: "bad token" }, 400);
    if (payload !== undefined && (typeof payload !== "string" || !payload || payload.length > MAX_PAYLOAD || !/^[A-Za-z0-9+/=]+$/.test(payload) || !Number.isSafeInteger(revision) || revision < 0))
      return json({ error: "bad change" }, 400);
    try {
      const digest = hex(await crypto.subtle.digest("SHA-256", enc.encode(token)));
      if (!(await allowed(env, digest))) return json({ error: "unknown link" }, 403);
      const file = `homework/${digest}.json`;
      for (let attempt = 0; attempt < 3; attempt++) {
        const { row, sha } = await read(env, file);
        if (payload === undefined) return json(row);
        if (revision !== row.revision) return json(row, 409);
        const next = { revision: row.revision + 1, payload, at: new Date(now()).toISOString() };
        if (await write(env, file, sha, next)) return json({ revision: next.revision, payload });
      }
      return json(await read(env, file).then(x => x.row), 409);
    } catch (e) {
      // Only a stage and a status code (e.g. "github write 403"), never a token or data.
      const why = String(e?.message || "error").replace(/[^a-z0-9 .-]/gi, "").slice(0, 60);
      console.error("ourday-ticks: " + why);
      return json({ error: "storage unavailable", why }, 503);
    }
  };
}

const handle = makeHandler();
export default { fetch: (request, env) => handle(request, env) };
