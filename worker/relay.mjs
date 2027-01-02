// OurDay Mashov relay: lets the phone version talk to Mashov from a browser, which can't send Mashov's cookies,
// Origin or Referer itself. It forwards one request, returns the answer and keeps nothing: no storage, no logs of
// bodies, logins or cookies. The Mashov session (cookies, CSRF token) lives on the parent's phone and comes with
// every request. Read-only except the sign-in (and the new password Mashov asks for after a temporary one): only the paths the sync reads are allowed.
//
// POST / with JSON { method, path, body?, cookies?, csrf?, devicePass? }   (devicePass: the login only, as Mashov's app sends it)
//   -> { status, headers: { "x-csrf-token"?, reason?, "content-type"?, devicepass? }, body (text), cookies: { name: value } }
// Env: ALLOW_ORIGINS, a comma-separated list of page origins that may call it (e.g. https://ben-bonobo.github.io).

const MASHOV = "https://web.mashov.info/api/";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36";
const GUID = "[0-9a-fA-F-]{8,40}";
// Exactly what src/mashov.mts reads. Anything else is refused.
const ALLOW = [
  ["POST", /^login$/],
  ["POST", /^user\/password$/],   // a new password after a temporary one, only when Mashov asks for it at sign-in
  ["GET", /^(holidays|bells)$/],
  ["GET", new RegExp(`^students/${GUID}/(timetable|homework|behave|grades|groups|lessons/plans|messageBoard)$`)],
  ["GET", /^mail\/inbox\/conversations\?skip=\d{1,4}&take=\d{1,3}$/],
  ["GET", /^mail\/conversations\/[0-9A-Za-z-]{1,64}$/],
];
export const allowedPath = (method, path) => typeof path === "string" && ALLOW.some(([m, r]) => m === method && r.test(path));

const COOKIE_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/, COOKIE_VALUE = /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]{0,4096}$/;
const MAX_IN = 16 * 1024, MAX_OUT = 4 * 1024 * 1024, PER_MINUTE = 600;

export function makeRelay({ fetch: f = fetch, now = () => Date.now() } = {}) {
  const hits = new Map();   // per-IP count for the current minute, in memory only (best effort, per isolate)
  const limited = ip => {
    const minute = Math.floor(now() / 60000), k = ip + "|" + minute, n = (hits.get(k) || 0) + 1;
    if (hits.size > 5000) hits.clear();
    hits.set(k, n); return n > PER_MINUTE;
  };
  const origins = env => String(env?.ALLOW_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  const cors = origin => ({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type", "Access-Control-Max-Age": "86400", Vary: "Origin" });
  const answer = (status, data, origin) => new Response(JSON.stringify(data), { status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...(origin ? cors(origin) : {}) } });

  return async function handle(request, env) {
    const origin = request.headers.get("origin") || "";
    if (!origins(env).includes(origin)) return answer(403, { error: "origin" });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    if (request.method !== "POST") return answer(405, { error: "method" }, origin);
    if (limited(request.headers.get("cf-connecting-ip") || "?")) return answer(429, { error: "slow down" }, origin);
    const raw = await request.text();
    if (raw.length > MAX_IN) return answer(413, { error: "too big" }, origin);
    let q; try { q = JSON.parse(raw); } catch { return answer(400, { error: "json" }, origin); }
    const method = q?.method === "POST" ? "POST" : q?.method === "GET" ? "GET" : "";
    if (!allowedPath(method, q?.path)) return answer(403, { error: "path" }, origin);
    const cookies = Object.entries(q.cookies && typeof q.cookies === "object" ? q.cookies : {})
      .filter(([k, v]) => COOKIE_NAME.test(k) && typeof v === "string" && COOKIE_VALUE.test(v)).slice(0, 20);
    const headers = { Accept: "application/json", Origin: "https://web.mashov.info", Referer: "https://web.mashov.info/students/main", "User-Agent": UA };
    if (method === "POST") headers["Content-Type"] = "application/json";
    if (cookies.length) headers.Cookie = cookies.map(([k, v]) => `${k}=${v}`).join("; ");
    if (typeof q.csrf === "string" && /^[\x21-\x7E]{1,512}$/.test(q.csrf)) headers["X-Csrf-Token"] = q.csrf;
    if (q.path === "login" && typeof q.devicePass === "string" && /^[\x20-\x7E]{1,4096}$/.test(q.devicePass)) headers.devicePass = q.devicePass;
    let r;
    try {
      r = await f(MASHOV + q.path, { method, headers, redirect: "manual", signal: AbortSignal.timeout(30000),
        body: method === "POST" ? JSON.stringify(q.body ?? {}) : undefined });
    } catch { return answer(502, { error: "mashov unreachable" }, origin); }
    const body = await r.text();
    if (body.length > MAX_OUT) return answer(502, { error: "answer too big" }, origin);
    const set = {};
    for (const sc of r.headers.getSetCookie?.() || []) {
      const [pair] = sc.split(";"); const i = pair.indexOf("=");
      if (i > 0) set[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
    }
    const out = {};
    for (const h of ["x-csrf-token", "reason", "content-type", "devicepass"]) { const v = r.headers.get(h); if (v) out[h] = v; }
    return answer(200, { status: r.status, headers: out, body, cookies: set }, origin);
  };
}

const handle = makeRelay();
export default { fetch: (request, env) => handle(request, env) };
