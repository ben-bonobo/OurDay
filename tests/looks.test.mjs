import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { open } from "../src/crypto.mts";
import { sealFamily, rotateInvites } from "../src/family.mts";
import { clean, openPayload } from "../src/homework.mts";

const ctx = {};
runInNewContext(readFileSync("public/looks.js", "utf8"), ctx);
const L = ctx.OurDayLooks;
const kids = () => ["gil", "libby"].map(id => ({ id, name: id, dated: [], tt: {} }));
// The children come from the data; family.json gives their starting looks (as the sync does).
const familyJson = JSON.parse(readFileSync("family.json", "utf8"));
L.configure(kids(), familyJson);

test("looks fall back to today's defaults and ignore anything outside the catalog", () => {
  assert.deepEqual({ ...L.resolve("gil") }, { icon: "🚀", color: "blue", world: "space", party: "confetti", sound: "on" });
  assert.equal(L.resolve("libby").icon, "🐱");
  const l = L.resolve("gil", { icon: "🦊", color: "teal" }, { icon: "<img src=x>", world: "moon", party: "rain" });
  assert.equal(l.icon, "🦊"); assert.equal(l.color, "teal"); assert.equal(l.world, "space"); assert.equal(l.party, "rain");
  assert.deepEqual(Object.keys(L.resolve("dad")), ["icon", "color"]);
  assert.equal(L.resolve("dad", { world: "space" }).world, undefined);
  const css = L.css({ gil: { color: "green" } });
  assert.match(css, /--gil:#1F7A43;--gil-soft:#EAF6EC/);
  assert.match(css, /^html:root\{/);
  assert.match(css, /html:root\[data-theme="dark"\]\{[^}]*--gil:#4FD07F/);
  assert.match(css, /--libby:#B0287A/);
});

test("channel ids map to page ids and back, and a channel can't name someone else", () => {
  assert.equal(L.toDoc("look-gil", "icon"), "gil.icon");
  assert.equal(L.fromDoc("look-gil", "gil.icon"), "icon");
  assert.equal(L.fromDoc("look-libby", "libby.party"), "party");
  assert.equal(L.fromDoc("look-gil", "libby.icon"), null);
  assert.equal(L.fromDoc("look-gil", "gil.secret"), null);
  assert.equal(L.fromDoc("look-parents", "dad.color"), "dad.color");
  assert.equal(L.fromDoc("look-parents", "gil.icon"), null);
  assert.ok(L.validId("look-parents", "parents.sound"));
  const grouped = L.group({ icon: { done: true, value: "🐼" }, color: { done: false, value: "red" }, world: { done: true, value: "lava" } }, "look-gil");
  assert.deepEqual(JSON.parse(JSON.stringify(grouped)), { gil: { icon: "🐼" } });
});

test("each child's link carries only its own look channel; the parent page holds all three", async () => {
  const docs = { "snap/current": { kids: kids(), status: "ok", looks: { gil: { icon: "🦊" }, libby: { icon: "🦄" }, dad: { icon: "☕" }, mom: { icon: "🌻" } } } };
  const box = await sealFamily({ docs, meta: {} }, "test");
  const parent = await open(box, "test");
  const { gil, libby, parents } = parent.meta.looks;
  const tokens = [gil, libby, parents, parent.meta.tasks.gil, parent.meta.tasks.libby, parent.meta.inbox].map(a => a.token);
  assert.equal(new Set(tokens).size, tokens.length);
  for (const id of ["gil", "libby"]) {
    const other = id === "gil" ? "libby" : "gil";
    const child = await open(box.views[id], parent.meta.invites[id].secret);
    assert.deepEqual(Object.keys(child.meta.looks), [id]);
    assert.deepEqual(child.meta.looks[id], parent.meta.looks[id]);
    const text = JSON.stringify(child);
    assert.ok(!text.includes(parent.meta.looks[other].token) && !text.includes(parent.meta.looks[other].key));
    assert.ok(!text.includes(parents.token));
    // The parents' icons travel to the child's page; the sibling's look doesn't.
    const shown = child.docs["snap/current"].looks;
    assert.equal(shown.dad.icon, "☕"); assert.equal(shown[id].icon, id === "gil" ? "🦊" : "🦄"); assert.equal(shown[other], undefined);
  }
  const again = await open(await sealFamily(parent, "test", box.salt), "test");
  assert.deepEqual(again.meta.looks, parent.meta.looks);
  rotateInvites(again.meta, "gil");
  const rotated = await open(await sealFamily(again, "test", box.salt), "test");
  assert.notEqual(rotated.meta.looks.gil.token, gil.token);
  assert.deepEqual(rotated.meta.looks.libby, libby);
  assert.deepEqual(rotated.meta.looks.parents, parents);
});

test("the git copy keeps the chosen value", () => {
  assert.deepEqual(clean({ icon: { done: true, time: 5, uid: "u", value: "🐙" }, x: { done: true } }), { icon: { done: true, time: 5, uid: "u", value: "🐙" } });
});

// A child's page in a sandbox: the real shim, tasks.js and looks.js, a fake Pages and a fake Worker.
async function childPage(id, box, secret, worker) {
  const storage = new Map();
  const localStorage = { removeItem: k => storage.delete(k), getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) };
  // Like the browser's: its own keys are the stored items, so Object.keys(localStorage) lists them.
  const store = new Proxy(Object.create(localStorage), { ownKeys: () => [...storage.keys()], getOwnPropertyDescriptor: (_, k) => storage.has(k) ? { enumerable: true, configurable: true, value: storage.get(k) } : undefined });
  const location = { hash: "#" + id + "&i=" + secret, pathname: "/" };
  const history = { replaceState(_a, _b, path) { location.hash = path.slice(1); } };
  const document = { createElement: () => ({}), head: { appendChild() {} }, addEventListener() {}, getElementById() {}, hidden: false };
  const sandbox = { addEventListener() {}, location, history, document, localStorage: store, navigator: { userAgent: "" }, matchMedia: () => ({}),
    setInterval() {}, setTimeout, crypto, atob, btoa, TextEncoder, TextDecoder, URLSearchParams, AbortSignal, JSON, Promise,
    fetch: async (url, init) => url.startsWith("data/") ? { ok: true, status: 200, text: async () => JSON.stringify(box) } : worker(init) };
  sandbox.window = sandbox;   // as in a browser, window is the global object
  for (const f of ["public/tasks.js", "public/looks.js", "public/shim.js"]) runInNewContext(readFileSync(f, "utf8"), sandbox, { filename: f });
  const db = await sandbox.claude.use("db");
  return db;
}

test("a child's page syncs its own look and can't reach a sibling's", async () => {
  const docs = { "snap/current": { kids: kids(), status: "ok" } };
  let box = await sealFamily({ docs, meta: { tasksUrl: "https://ticks.example/" } }, "test");
  const parent = await open(box, "test");
  box = await sealFamily(parent, "test", box.salt);   // second sync: tasksUrl travels in every bundle
  const rows = new Map(), seen = [];
  const worker = async init => {
    const { token, revision, payload } = JSON.parse(init.body);
    seen.push(token);
    let row = rows.get(token) || { revision: 0, payload: null };
    if (payload && revision !== row.revision) return Response.json(row, { status: 409 });
    if (payload) rows.set(token, row = { revision: revision + 1, payload });
    return Response.json(row);
  };
  const db = await childPage("gil", box, parent.meta.invites.gil.secret, worker);
  await new Promise(r => setTimeout(r, 30));
  await db.collection("looks").doc("gil.icon").set({ value: "🦖" });
  await db.collection("looks").doc("libby.icon").set({ value: "🦖" });   // nothing on Gil's page can write this
  await db.collection("looks").doc("dad.icon").set({ value: "🦖" });
  await new Promise(r => setTimeout(r, 60));
  const mine = parent.meta.looks.gil, sib = parent.meta.looks.libby, par = parent.meta.looks.parents;
  assert.ok(seen.includes(mine.token));
  assert.ok(!seen.includes(sib.token) && !seen.includes(par.token));
  const state = await openPayload(rows.get(mine.token).payload, "look-gil", mine);
  assert.equal(state.icon.value, "🦖");
  assert.deepEqual(Object.keys(state), ["icon"]);
});

test("any family: children from the data get distinct starting looks and their own card colours", () => {
  const c = {}; runInNewContext(readFileSync("public/looks.js", "utf8"), c);
  const M = c.OurDayLooks;
  M.configure([{ id: "kid1" }, { id: "kid2" }, { id: "kid3" }, { id: "dad" }, { id: "x y" }]);
  assert.deepEqual([...M.KIDS], ["kid1", "kid2", "kid3"]);
  assert.notEqual(M.resolve("kid1").icon, M.resolve("kid2").icon);
  assert.equal(M.channelOf("kid3"), "look-kid3");
  assert.deepEqual(JSON.parse(JSON.stringify(M.group({ "kid2.icon": { value: "🐼" }, "gil.icon": { value: "🐼" } }))), { kid2: { icon: "🐼" } });
  assert.match(M.css({}), /html \[data-k="kid3"\]\{--kc:var\(--kid3\)/);
  M.configure([{ id: "noa" }], { kids: [{ id: "noa", look: { icon: "🦄", color: "red", world: "lava" } }] });
  assert.deepEqual([...M.KIDS], ["noa"]);
  assert.equal(M.resolve("noa").icon, "🦄"); assert.equal(M.resolve("noa").world, "space");   // unknown world ignored
  assert.equal(M.DEFAULTS.kid1, undefined);
});
