// Deploys worker/chat.mjs (the parent teacher chat) to Cloudflare with the REST API and writes its address to
// state/chat-url.txt. Run by .github/workflows/chat-worker.yml. Prints no secret values.
// The Mashov login (MASHOV_SEMEL, MASHOV_USER, MASHOV_PASS, all as secrets) reaches the Worker only when the workflow is run by hand with "copy_login" ticked
// (or when it is pasted in the Cloudflare dashboard); otherwise the Worker keeps the secrets it already has.
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const env = k => (process.env[k] || "").trim();
const missing = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "PAGES_URL"].filter(k => !env(k));
if (missing.length) { console.log("::notice::The chat Worker is not deployed: missing " + missing.join(", ") + ". See docs/setup.md#teacher-chat."); process.exit(0); }
const NAME = "ourday-chat";
const api = "https://api.cloudflare.com/client/v4/accounts/" + env("CLOUDFLARE_ACCOUNT_ID");
async function cf(path, init = {}) {
  const r = await fetch(api + path, { ...init, headers: { authorization: "Bearer " + env("CLOUDFLARE_API_TOKEN"), ...(init.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok && body.success !== false, status: r.status, body };
}
const why = res => (res.body.errors || []).map(e => `${e.code} ${e.message}`).join("; ").slice(0, 300) || "HTTP " + res.status;

// KV keeps the Mashov session between requests. Without KV permission on the token the Worker still runs,
// holding the session in memory (it logs in a little more often).
let kv = null;
const list = await cf("/storage/kv/namespaces?per_page=100");
if (list.ok) kv = list.body.result.find(n => n.title === NAME)?.id || null;
if (list.ok && !kv) { const made = await cf("/storage/kv/namespaces", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: NAME }) }); if (made.ok) kv = made.body.result.id; }
if (!kv) console.log("::notice::No KV namespace (the API token needs Workers KV Storage: Edit). The chat Worker keeps its Mashov session in memory.");

const pages = new URL(env("PAGES_URL"));
// A fixed device id, so Mashov sees the Worker as one known device and doesn't email about a new one each time.
const h = createHash("sha256").update("ourday-chat\n" + env("CLOUDFLARE_ACCOUNT_ID")).digest("hex");
const deviceUuid = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
const copy = env("COPY_LOGIN") === "true" && env("MASHOV_USER") && env("MASHOV_PASS");
const bindings = [
  { type: "plain_text", name: "ALLOWED_ORIGIN", text: pages.origin },
  { type: "plain_text", name: "ACCESS_URL", text: new URL("data/chat-access.json", pages).href },
  { type: "plain_text", name: "DEVICE_UUID", text: deviceUuid },
  ...(kv ? [{ type: "kv_namespace", name: "CHAT_KV", namespace_id: kv }] : []),
  ...(copy ? [{ type: "secret_text", name: "MASHOV_USER", text: env("MASHOV_USER") }, { type: "secret_text", name: "MASHOV_PASS", text: env("MASHOV_PASS") },
    ...(env("MASHOV_SEMEL") ? [{ type: "secret_text", name: "MASHOV_SEMEL", text: env("MASHOV_SEMEL") }] : [])] : []),
];
const form = new FormData();
form.append("metadata", new Blob([JSON.stringify({ main_module: "chat.mjs", compatibility_date: "2025-01-01", bindings, keep_bindings: ["secret_text"], observability: { enabled: true } })], { type: "application/json" }));
form.append("chat.mjs", new Blob([await readFile("worker/chat.mjs")], { type: "application/javascript+module" }), "chat.mjs");
const up = await cf(`/workers/scripts/${NAME}`, { method: "PUT", body: form });
if (!up.ok) { console.log("::error::Uploading the chat Worker failed: " + why(up)); process.exit(1); }

const sub = await cf("/workers/subdomain");
if (!sub.ok || !sub.body.result?.subdomain) { console.log("::error::No workers.dev subdomain yet. Run the ticks Worker workflow once first."); process.exit(1); }
const on = await cf(`/workers/scripts/${NAME}/subdomain`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: true, previews_enabled: false }) });
if (!on.ok) { console.log("::error::Could not turn on the workers.dev address: " + why(on)); process.exit(1); }
const url = `https://${NAME}.${sub.body.result.subdomain}.workers.dev/`;

// Smoke test: an unknown token must be refused (403), or the access list isn't published yet (first deploy).
let status = 0, note = "";
for (let i = 0; i < 12 && status !== 403; i++) {
  if (i) await new Promise(r => setTimeout(r, 10_000));
  const r = await fetch(url, { method: "POST", body: JSON.stringify({ token: "0".repeat(64), op: "threads" }) }).catch(() => null);
  status = r?.status || 0; note = r ? (await r.json().catch(() => ({}))).error || "" : "";
  if (status === 503 && /^access list/.test(note)) break;
}
if (status !== 403 && !(status === 503 && /^access list/.test(note))) { console.log(`::error::The chat Worker at ${url} answered ${status} ${note}.`); process.exit(1); }
await writeFile("state/chat-url.txt", url + "\n");
const msg = `Chat Worker live at ${url}${kv ? " (KV on)" : ""}. Mashov login: ${copy ? "copied from the repo secrets" : "kept as set in Cloudflare"}.`;
console.log(msg);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, msg + "\n");
