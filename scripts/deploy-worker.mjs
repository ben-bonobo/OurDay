// Deploys worker/ticks.mjs to Cloudflare with the REST API (no wrangler, no dependencies) and writes its
// address to state/ticks-url.txt. Run by .github/workflows/worker.yml. Prints no secret values.
import { readFile, writeFile, appendFile } from "node:fs/promises";

const env = k => (process.env[k] || "").trim();
// TICKS_GITHUB_TOKEN is optional: without it the Worker keeps the GITHUB_TOKEN secret already set in the Cloudflare dashboard.
const need = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "PAGES_URL", "GITHUB_REPOSITORY"];
const missing = need.filter(k => !env(k));
if (missing.length) {
  console.log("::notice::The ticks Worker is not deployed: missing " + missing.join(", ") + ". See docs/setup.md#homework-ticks.");
  process.exit(0);
}
const NAME = "ourday-ticks";
const api = "https://api.cloudflare.com/client/v4/accounts/" + env("CLOUDFLARE_ACCOUNT_ID");
const auth = { authorization: "Bearer " + env("CLOUDFLARE_API_TOKEN") };
async function cf(path, init = {}) {
  const r = await fetch(api + path, { ...init, headers: { ...auth, ...(init.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok && body.success !== false, status: r.status, body };
}
const why = res => (res.body.errors || []).map(e => `${e.code} ${e.message}`).join("; ").slice(0, 300) || "HTTP " + res.status;

const pages = new URL(env("PAGES_URL"));
const bindings = [
  { type: "plain_text", name: "REPO", text: env("GITHUB_REPOSITORY") },
  { type: "plain_text", name: "TICKS_BRANCH", text: "ticks" },
  { type: "plain_text", name: "ACCESS_URL", text: new URL("data/task-access.json", pages).href },
  { type: "plain_text", name: "ALLOWED_ORIGIN", text: pages.origin },
  ...(env("TICKS_GITHUB_TOKEN") ? [{ type: "secret_text", name: "GITHUB_TOKEN", text: env("TICKS_GITHUB_TOKEN") }] : []),
];
const form = new FormData();
form.append("metadata", new Blob([JSON.stringify({ main_module: "ticks.mjs", compatibility_date: "2025-01-01", bindings, keep_bindings: ["secret_text"], observability: { enabled: true } })], { type: "application/json" }));
form.append("ticks.mjs", new Blob([await readFile("worker/ticks.mjs")], { type: "application/javascript+module" }), "ticks.mjs");
const up = await cf(`/workers/scripts/${NAME}`, { method: "PUT", body: form });
if (!up.ok) { console.log("::error::Uploading the Worker failed: " + why(up)); process.exit(1); }

// The account's workers.dev subdomain: use it, or make one the first time.
let sub = await cf("/workers/subdomain");
if (!sub.ok || !sub.body.result?.subdomain) {
  const base = env("GITHUB_REPOSITORY_OWNER").toLowerCase().replace(/[^a-z0-9-]/g, "") || "ourday";
  for (const name of [base, base + "-" + Math.random().toString(36).slice(2, 7)]) {
    sub = await cf("/workers/subdomain", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ subdomain: name }) });
    if (sub.ok) break;
  }
  if (!sub.ok) { console.log("::error::Could not set up a workers.dev subdomain: " + why(sub) + ". Open Workers & Pages in the Cloudflare dashboard once, then run this again."); process.exit(1); }
}
const on = await cf(`/workers/scripts/${NAME}/subdomain`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: true, previews_enabled: false }) });
if (!on.ok) { console.log("::error::Could not turn on the workers.dev address: " + why(on)); process.exit(1); }
const url = `https://${NAME}.${sub.body.result.subdomain}.workers.dev/`;

if (!env("TICKS_GITHUB_TOKEN")) console.log("No TICKS_GITHUB_TOKEN repo secret: kept the Worker's own GITHUB_TOKEN secret.");
// Smoke test: an unknown link must be refused with 403 (Worker up, access list readable). New addresses take a moment.
let status = 0;
for (let i = 0; i < 12 && status !== 403; i++) {
  if (i) await new Promise(r => setTimeout(r, 10_000));
  status = await fetch(url, { method: "POST", body: JSON.stringify({ token: "0".repeat(64) }) }).then(r => r.status, () => 0);
}
if (status !== 403) { console.log(`::error::The Worker at ${url} answered ${status} instead of 403.`); process.exit(1); }
await writeFile("state/ticks-url.txt", url + "\n");
console.log("Ticks Worker live at " + url);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `Ticks Worker live at ${url}\n`);
