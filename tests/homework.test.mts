import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { backupTicks, readBackup, sealBackup, backupChanged, merge, prune, openPayload, sealPayload, type Access } from "../src/homework.mts";

const access = (): Access => ({ token: randomBytes(32).toString("hex"), key: randomBytes(32).toString("base64") });
// The same fake service as tests/tasks.test.mjs: compare-and-set on revision.
function service() {
  const rows = new Map<string, { revision: number; payload: string | null }>();
  let online = true, writes = 0;
  const fetch = async (_url: string, opts: RequestInit) => {
    if (!online) throw Error("offline");
    const { token, payload, revision } = JSON.parse(String(opts.body));
    let row = rows.get(token) || { revision: 0, payload: null };
    if (payload && revision !== row.revision) return Response.json(row, { status: 409 });
    if (payload) { rows.set(token, row = { revision: revision + 1, payload }); writes++; }
    return Response.json(row);
  };
  return { rows, fetch, get writes() { return writes; }, set online(v: boolean) { online = v; } };
}
const device = (fetch: any) => new Function("fetch", readFileSync("public/tasks.js", "utf8") + ";return startTaskSync")(fetch);
function client(fetch: any, kid: string, creds: Access) {
  const storage = Object.create({ getItem(k: string) { return this[k]; }, setItem(k: string, v: string) { this[k] = v; }, removeItem(k: string) { delete this[k]; } });
  const d: any = { storage };
  return Object.assign(d, device(fetch)({ access: creds, kid, storage, legacy: {}, valid: () => true, apply: (s: any) => d.state = s, status: (s: any) => d.status = s }));
}
async function settled(c: any) {
  for (let i = 0; i < 200 && c.status !== "ok"; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(c.status, "ok");
}

test("payloads match the devices' format both ways", async () => {
  const svc = service(), a = access();
  const phone = client(svc.fetch, "gil", a);
  phone.change("hw1", true); await settled(phone);
  const read = await openPayload(svc.rows.get(a.token)!.payload, "gil", a);
  assert.equal(read.hw1.done, true);
  await assert.rejects(openPayload(svc.rows.get(a.token)!.payload, "libby", a));   // bound to the child
  const later = await sealPayload({ hw2: { done: true, time: 5, uid: "x" } }, "gil", a);
  svc.rows.set(a.token, { revision: 9, payload: later });
  await phone.sync();
  assert.equal(phone.state.hw2.done, true);
});

test("a run copies live ticks into git and leaves the service alone", async () => {
  const svc = service(), gil = access(), libby = access();
  const p = client(svc.fetch, "gil", gil);
  p.change("hw1", true); await settled(p);
  const before = svc.writes;
  const { backup, results } = await backupTicks({ backup: { v: 1, kids: {} }, tasks: { gil, libby }, valid: () => true, url: "u", fetch: svc.fetch });
  assert.deepEqual(results, { gil: "saved", libby: "unchanged" });
  assert.equal(backup.kids.gil.hw1.done, true);
  assert.equal(svc.writes, before);
  const again = await backupTicks({ backup, tasks: { gil, libby }, valid: () => true, url: "u", fetch: svc.fetch });
  assert.deepEqual(again.results, { gil: "unchanged", libby: "unchanged" });
  assert.equal(backupChanged(backup, again.backup), false);
});

test("an emptied service gets its ticks back from git, and devices see them", async () => {
  const svc = service(), gil = access();
  const stored = { v: 1 as const, kids: { gil: { hw1: { done: true, time: 10, uid: "a" }, hw2: { done: false, time: 20, uid: "b" } } } };
  const { results } = await backupTicks({ backup: stored, tasks: { gil }, valid: () => true, url: "u", fetch: svc.fetch });
  assert.equal(results.gil, "restored");
  const phone = client(svc.fetch, "gil", gil);
  await phone.sync();
  assert.equal(phone.state.hw1.done, true);
  assert.equal(phone.state.hw2.done, false);
});

test("a device that wrote first after a loss keeps its tick and gets the rest back", async () => {
  const svc = service(), gil = access();
  const phone = client(svc.fetch, "gil", gil);
  phone.change("hw3", true); await settled(phone);
  const stored = { v: 1 as const, kids: { gil: { hw1: { done: true, time: 10, uid: "a" }, hw3: { done: false, time: 1, uid: "z" } } } };
  const { backup, results } = await backupTicks({ backup: stored, tasks: { gil }, valid: () => true, url: "u", fetch: svc.fetch });
  assert.equal(results.gil, "restored");
  assert.equal(backup.kids.gil.hw3.done, true);   // the newer device tick wins
  await phone.sync();
  assert.equal(phone.state.hw1.done, true);
  assert.equal(phone.state.hw3.done, true);
});

test("errors and clashes keep the git copy", async () => {
  const svc = service(), gil = access();
  const stored = { v: 1 as const, kids: { gil: { hw1: { done: true, time: 10, uid: "a" } } } };
  svc.online = false;
  let run = await backupTicks({ backup: stored, tasks: { gil }, valid: () => true, url: "u", fetch: svc.fetch });
  assert.deepEqual(run.results, { gil: "error" });
  assert.deepEqual(run.reasons, { gil: "network" });
  assert.deepEqual(run.backup.kids.gil, stored.kids.gil);
  const denied = await backupTicks({ backup: stored, tasks: { gil }, valid: () => true, url: "u", fetch: async () => new Response("no", { status: 403 }) });
  assert.deepEqual(denied.reasons, { gil: "http 403" });
  svc.online = true;
  svc.rows.set(gil.token, { revision: 1, payload: "not-a-valid-payload" });   // wrong key or garbage
  run = await backupTicks({ backup: stored, tasks: { gil }, valid: () => true, url: "u", fetch: svc.fetch });
  assert.deepEqual(run.results, { gil: "error" });
  assert.deepEqual(run.reasons, { gil: "decrypt" });
  assert.deepEqual(run.backup.kids.gil, stored.kids.gil);
  // A device writes between the run's read and write: the run backs off, nothing is overwritten.
  svc.rows.delete(gil.token);
  let first = true;
  const racing = async (u: string, o: RequestInit) => {
    const body = JSON.parse(String(o.body));
    if (body.payload && first) { first = false; svc.rows.set(gil.token, { revision: 1, payload: await sealPayload({ hw9: { done: true, time: 99 } }, "gil", gil) }); }
    return svc.fetch(u, o);
  };
  run = await backupTicks({ backup: stored, tasks: { gil }, valid: () => true, url: "u", fetch: racing as any });
  assert.equal(run.results.gil, "conflict");
  assert.equal((await openPayload(svc.rows.get(gil.token)!.payload, "gil", gil)).hw9.done, true);
});

test("merge and prune follow the devices' rules", () => {
  const now = 200 * 86400000;
  assert.deepEqual(merge({ a: { done: true, time: 1, uid: "a" } }, { a: { done: false, time: 1, uid: "b" } }).a.done, false);
  assert.deepEqual(merge({ a: { done: true, time: 2 } }, { a: { done: false, time: 1 } }).a.done, true);
  const old = { done: true, time: now - 91 * 86400000 }, recent = { done: true, time: now - 10 * 86400000 };
  assert.deepEqual(Object.keys(prune({ old, recent, current: old }, id => id === "current", now)).sort(), ["current", "recent"]);
});

test("the git copy is sealed with the dashboard password and holds no readable ticks", async () => {
  const b = { v: 1 as const, kids: { gil: { "hw-secret-key": { done: true, time: 1 } } } };
  const box = await sealBackup(b, "pw");
  assert.ok(!JSON.stringify(box).includes("hw-secret-key"));
  assert.deepEqual(await readBackup(box, "pw"), b);
  await assert.rejects(readBackup(box, "other"));
  assert.deepEqual(await readBackup(null, "pw"), { v: 1, kids: {} });
});
