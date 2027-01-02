import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { makeRelay, allowedPath } from "../worker/relay.mjs";
import { runSync, relayTransport } from "../src/mashov.mts";

const ORIGIN = "https://parents.example", env = { ALLOW_ORIGINS: ORIGIN };
const G = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

// A fake Mashov behind the relay; it records what the relay sent.
function mashov() {
  const seen: { url: string; init: any }[] = [];
  const routes: Record<string, () => Response> = {
    login: () => { const r = json({ accessToken: { children: [{ childGuid: G, privateName: "נועה", classCode: "ג", classNum: 1 }] } }, 200, { "x-csrf-token": "csrf1", devicePass: JSON.stringify({ id: "dev-1", key: "k" }) });
      r.headers.append("set-cookie", "MashovAuth=abc; path=/; secure"); return r; },
    holidays: () => json([]),
    bells: () => json([{ lessonNumber: 1, startTime: "08:00:00", endTime: "08:45:00" }]),
    [`students/${G}/timetable`]: () => json([1, 2, 3, 4, 5].map(day => ({ timeTable: { day, lesson: 1, groupId: 7 }, groupDetails: { groupId: 7, subjectName: "חשבון" } }))),
    [`students/${G}/homework`]: () => json([]),
  };
  const f = (async (url: string, init: any) => {
    seen.push({ url, init });
    const path = String(url).replace("https://web.mashov.info/api/", "").split("?")[0];
    return (routes[path] || (() => json([], 404)))();
  }) as typeof fetch;
  return { f, seen };
}
const call = (relay: any, body: unknown, origin = ORIGIN, method = "POST") =>
  relay(new Request("https://relay.example/", { method, headers: { origin, "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body) : undefined }), env);

test("relay: only the paths the sync reads, read-only except the login", () => {
  assert.ok(allowedPath("POST", "login"));
  assert.ok(allowedPath("POST", "user/password"));
  assert.ok(!allowedPath("GET", "user/password"));
  assert.ok(!allowedPath("POST", "user/email"));
  assert.ok(allowedPath("GET", `students/${G}/grades`));
  assert.ok(allowedPath("GET", `students/${G}/groups`));
  assert.ok(allowedPath("GET", "mail/inbox/conversations?skip=0&take=30"));
  assert.ok(!allowedPath("GET", "login"));
  assert.ok(!allowedPath("POST", `students/${G}/grades`));
  assert.ok(!allowedPath("POST", "mail/messages"));                       // never sends mail
  assert.ok(!allowedPath("GET", `students/${G}/../../user`));
  assert.ok(!allowedPath("GET", "https://evil.example/"));
});

test("relay: other sites are refused, and the answer carries no cookie of the relay's own", async () => {
  const { f } = mashov(), relay = makeRelay({ fetch: f });
  assert.equal((await call(relay, { method: "GET", path: "bells" }, "https://evil.example")).status, 403);
  const pre = await call(relay, null, ORIGIN, "OPTIONS");
  assert.equal(pre.status, 204); assert.equal(pre.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal((await call(relay, { method: "GET", path: "user/details" })).status, 403);
  const ok = await call(relay, { method: "GET", path: "bells" });
  assert.equal(ok.status, 200); assert.equal(ok.headers.get("set-cookie"), null); assert.equal(ok.headers.get("cache-control"), "no-store");
});

test("relay: the phone's session goes in as Mashov expects and comes back to the phone", async () => {
  const { f, seen } = mashov(), relay = makeRelay({ fetch: f });
  const r = await (await call(relay, { method: "POST", path: "login", body: { username: "u" } })).json();
  assert.equal(r.status, 200); assert.equal(r.headers["x-csrf-token"], "csrf1"); assert.deepEqual(r.cookies, { MashovAuth: "abc" });
  await call(relay, { method: "GET", path: "bells", cookies: { MashovAuth: "abc", "bad name": "x", Evil: "a;b" }, csrf: "csrf1" });
  const h = seen.at(-1)!.init.headers;
  assert.equal(h.Cookie, "MashovAuth=abc"); assert.equal(h["X-Csrf-Token"], "csrf1"); assert.equal(h.Origin, "https://web.mashov.info");
  assert.equal(seen.at(-1)!.init.redirect, "manual");
});

test("a browser's sync through the relay builds the same day as the nightly job", async () => {
  const { f } = mashov(), relay = makeRelay({ fetch: f });
  const viaRelay = relayTransport("https://relay.example/", (async (url: string, init: any) =>
    relay(new Request(url, { ...init, headers: { ...init.headers, origin: ORIGIN } }), env)) as typeof fetch);
  const creds = { semel: 1, username: "u", password: "p" };
  const phone = await runSync({ creds, snap: null, inbox: null, session: {}, transport: viaRelay });
  assert.equal(phone.result.ok, true);
  assert.equal(phone.snap.kids[0].id, "kid1");
  assert.equal(phone.snap.kids[0].tt["1"][0].subject, "חשבון");
  assert.deepEqual(phone.session!.cookies, { MashovAuth: "abc" });
  const real = globalThis.fetch; globalThis.fetch = f;
  try {
    const night = await runSync({ creds, snap: null, inbox: null, session: {} });
    const strip = (s: any) => ({ ...s, updatedAt: null });
    assert.deepEqual(strip(phone.snap), strip(night.snap));
  } finally { globalThis.fetch = real; }
});

test("public/mashov.js is src/mashov.mts with the types stripped", () => {
  const built = stripTypeScriptTypes(readFileSync("src/mashov.mts", "utf8"), { mode: "strip" });
  assert.equal(readFileSync("public/mashov.js", "utf8"), "// Generated from src/mashov.mts by scripts/build-mashov.mjs. Don't edit.\n" + built);
});

test("a new login sends back Mashov's device key, directly and through the relay", async () => {
  for (const via of ["relay", "direct"]) {
    const { f, seen } = mashov(), relay = makeRelay({ fetch: f });
    const transport = via === "relay" ? relayTransport("https://relay.example/", (async (url: string, init: any) =>
      relay(new Request(url, { ...init, headers: { ...init.headers, origin: ORIGIN } }), env)) as typeof fetch) : undefined;
    const real = globalThis.fetch; if (!transport) globalThis.fetch = f;
    try {
      const creds = { semel: 1, username: "u", password: "p" };
      const first = await runSync({ creds, snap: null, inbox: null, session: {}, transport });
      assert.deepEqual(first.session!.devicePass, { id: "dev-1", key: "k" }, via);
      const firstLogin = seen.find(x => x.url.endsWith("/login"))!;
      assert.equal(firstLogin.init.headers.devicePass, undefined, via);             // nothing to send the first time
      // The saved session is refused (401 from a 404 route here), so it logs in again, now with the key.
      const stale = { ...first.session!, kids: [{ guid: "ffffffff-0000-0000-0000-000000000000", name: "x", cls: "" }] };
      await runSync({ creds, snap: first.snap, inbox: null, session: stale, transport });
      const logins = seen.filter(x => x.url.endsWith("/login"));
      assert.equal(logins.length, 2, via);
      assert.equal(logins[1].init.headers.devicePass, JSON.stringify({ id: "dev-1", key: "k" }), via);
    } finally { globalThis.fetch = real; }
  }
});
