import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "../src/crypto.mts";
import { sealFamily, rotateInvites } from "../src/family.mts";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("child links stay scoped across sync and reopen without a password", async () => {
  const kids = ["gil", "libby"].map(id => ({ id, name: id, dated: [], tt: {} }));
  const docs = { "snap/current": { kids, status: "ok" }, "inbox/current": { private: true } };
  let box = await sealFamily({ docs, meta: {} }, "test");
  const parent = await open(box, "test");
  const next = await sealFamily(parent, "test", box.salt);
  for (const { id } of kids) {
    const secret = parent.meta.invites[id].secret;
    assert.ok(!JSON.stringify(box).includes(secret));
    await assert.rejects(open(box, secret));
    await assert.rejects(open(box.views[id === "gil" ? "libby" : "gil"], secret));
    const storage = new Map();
    const localStorage = { removeItem: k => storage.delete(k), getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) };
    for (const first of [true, false]) {
      const window = { addEventListener() {} };
      const location = { hash: "#" + id + (first ? "&i=" + secret : ""), pathname: "/" };
      const history = { replaceState(_a,_b,path) { location.hash = path.slice(1); } };
      const document = { createElement: () => ({}), head: { appendChild() {} }, addEventListener() {}, getElementById() {} };
      runInNewContext(readFileSync("public/shim.js", "utf8"), {
        window, location, history, document, localStorage, navigator: { userAgent: "" },
        matchMedia: () => ({}), setInterval() {}, crypto, atob, btoa, TextEncoder, TextDecoder, URLSearchParams,
        fetch: async () => ({ ok: true, text: async () => JSON.stringify(first ? box : next) }),
      });
      const db = await window.claude.use("db");
      assert.equal(location.hash, "#" + id);
      assert.equal(storage.has("ourday.key"), false);
      assert.equal(storage.get("ourday.kid"), id);
      assert.equal((await db.doc("inbox/current").get()).exists, false);
      const snap = (await db.doc("snap/current").get()).data();
      assert.equal(snap.kids.length, 1);
      assert.equal(snap.kids[0].id, id);
      assert.equal(await (await window.claude.use("user")).isOwner(), false);
    }
  }
});

test("a rotated child link stops opening and the sibling keeps theirs", async () => {
  const { rotateInvites } = await import("../src/family.mts");
  const kids = ["gil", "libby"].map(id => ({ id, name: id, dated: [], tt: {} }));
  const docs = { "snap/current": { kids, status: "ok", custody: { anchor: "2026-11-27" } } };
  const box = await sealFamily({ docs, meta: {} }, "test");
  const parent = await open(box, "test");
  const oldGil = parent.meta.invites.gil.secret, libby = parent.meta.invites.libby.secret;
  assert.equal((await open(box.views.gil, oldGil)).docs["snap/current"].custody.anchor, "2026-11-27");
  assert.deepEqual(rotateInvites(parent.meta, "gil"), ["gil"]);
  assert.deepEqual(rotateInvites(parent.meta, "none"), []);
  const next = await sealFamily(parent, "test", box.salt);
  const again = await open(next, "test");
  assert.notEqual(again.meta.invites.gil.secret, oldGil);
  assert.equal(again.meta.invites.libby.secret, libby);
  await assert.rejects(open(next.views.gil, oldGil));
  await open(next.views.libby, libby);
});

test("inbox read status gets a parent-only channel that stays the same across syncs", async () => {
  const kids = ["gil", "libby"].map(id => ({ id, name: id, dated: [], tt: {} }));
  const box = await sealFamily({ docs: { "snap/current": { kids, status: "ok" } }, meta: {} }, "test");
  const parent = await open(box, "test");
  assert.match(parent.meta.inbox.token, /^[0-9a-f]{64}$/);
  assert.ok(parent.meta.inbox.key);
  assert.ok(!Object.values(parent.meta.tasks).some((a: any) => a.token === parent.meta.inbox.token));
  for (const id of ["gil", "libby"]) {
    const child = await open(box.views[id], parent.meta.invites[id].secret);
    assert.equal(child.meta.inbox, undefined);
    assert.ok(!JSON.stringify(child).includes(parent.meta.inbox.token));
  }
  const again = await open(await sealFamily(parent, "test", box.salt), "test");
  assert.deepEqual(again.meta.inbox, parent.meta.inbox);
});

test("the teacher chat token is parent-only and stays the same across syncs", async () => {
  const kids = ["gil", "libby"].map(id => ({ id, name: id, dated: [], tt: {} }));
  const box = await sealFamily({ docs: { "snap/current": { kids, status: "ok" } }, meta: { chatUrl: "https://chat.test/" } }, "test");
  const parent = await open(box, "test");
  assert.match(parent.meta.chat.token, /^[0-9a-f]{64}$/);
  assert.notEqual(parent.meta.chat.token, parent.meta.inbox.token);
  for (const id of ["gil", "libby"]) {
    const child = await open(box.views[id], parent.meta.invites[id].secret);
    assert.equal(child.meta.chat, undefined);
    assert.equal(child.meta.chatUrl, undefined);
    assert.ok(!JSON.stringify(child).includes(parent.meta.chat.token));
  }
  const again = await open(await sealFamily(parent, "test", box.salt), "test");
  assert.deepEqual(again.meta.chat, parent.meta.chat);
});

test("any number of children: one private view each, and rotating 'all' renews every link", async () => {
  const kids = ["kid1", "kid2", "kid3"].map(id => ({ id, name: id, dated: [], tt: {} }));
  const parent = { docs: { "snap/current": { kids, status: "ok" } }, collections: {}, meta: {} as Record<string, any> };
  const box = await sealFamily(parent, "test");
  assert.deepEqual(Object.keys(box.views).sort(), ["kid1", "kid2", "kid3"]);
  const before = Object.fromEntries(Object.entries(parent.meta.invites).map(([k, v]: any) => [k, v.secret]));
  assert.deepEqual(rotateInvites(parent.meta, "all").sort(), ["kid1", "kid2", "kid3"]);
  await sealFamily(parent, "test", box.salt);
  for (const id of ["kid1", "kid2", "kid3"]) assert.notEqual(parent.meta.invites[id].secret, before[id]);
  assert.deepEqual(rotateInvites(parent.meta, "nobody"), []);
});
