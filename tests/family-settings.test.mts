import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { open } from "../src/crypto.mts";
import { sealFamily, familyChannel } from "../src/family.mts";
import { importDates } from "../src/dates.mts";

const ctx: any = { TextEncoder, Date, encodeURIComponent, URLSearchParams };
runInNewContext(readFileSync("public/school.js", "utf8"), ctx);
const S = ctx.OurDaySchool;
const j = (x: unknown) => JSON.parse(JSON.stringify(x));    // objects from the vm context compare by value

test("parents: one mark each, name and days; round-trip and limits", () => {
  for (const p of [{ name: "הורה", mask: S.ALL }, { name: "אמא של דני", mask: 0x0155 }, { name: "x".repeat(30), mask: 0 }]) {
    const v = S.formatParent(p); assert.ok(v.length <= 40, v);
    assert.deepEqual(j(S.parseParent(v)), { name: p.name.slice(0, 20), mask: p.mask });
  }
  assert.equal(S.formatParent({ name: "א|ב", mask: S.ALL }), "א ב|all");
  for (const bad of ["הורה", "הורה|xyz", "הורה|12345"]) assert.equal(S.parseParent(bad), null, bad);
});

test("nothing saved: one parent, 'הורה', full custody, no custody labels", () => {
  const P = S.parentsOf({}, {});
  assert.deepEqual(j(P.list), [{ slot: "dad", name: "הורה", mask: S.ALL }]);
  assert.equal(S.whoOn("2027-01-05", P), null);
  assert.equal(S.hasCustody(P), false);
});

test("family.json custody converts to two parents with exactly the old day pattern", () => {
  for (const anchor of ["2026-11-27", "2027-01-08"]) {
    const P = S.parentsOf({}, { custody: { anchor } });
    assert.deepEqual(j(P.list.map((p: any) => p.name)), ["אבא", "אמא"]);
    for (let i = 0; i < 70; i++) { const d = new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10); assert.equal(S.whoOn(d, P), S.custodyOn(d, anchor), d); }
  }
});

test("the older saved family setup (PR #39) reads into parents", () => {
  const two = S.parentsOf({ setup: { value: "ff|alt|2027-01-08|מיכל|דנה" } });
  assert.deepEqual(j(two.list.map((p: any) => p.name)), ["מיכל", "דנה"]);
  assert.equal(S.whoOn("2027-01-09", two), S.custodyOn("2027-01-09", "2027-01-08") === "dad" ? "dad" : "mom");
  assert.deepEqual(j(S.parentsOf({ setup: { value: "f|none|2027-01-08||" } }).list), [{ slot: "dad", name: "אמא", mask: S.ALL }]);
  assert.equal(S.hasCustody(S.parentsOf({ setup: { value: "tog|alt|2027-01-08||" } })), false);
});

test("saved parents win; a day shows a name only when exactly one parent holds it", () => {
  const even = S.maskOf([0, 1, 2], [3, 4, 5, 6]), odd = S.maskOf([3, 4, 5, 6], [0, 1, 2]);
  const col = { p1: { value: S.formatParent({ name: "נועה", mask: even }) }, p2: { value: S.formatParent({ name: "רון", mask: odd }) },
    p3: { value: S.formatParent({ name: "סבתא", mask: S.maskOf([6], [6]) }) }, cycle: { value: "2027-01-03" } };
  const P = S.parentsOf(col, { custody: { anchor: "2026-11-27" } });
  assert.deepEqual(j(P.list.map((p: any) => p.slot)), ["dad", "mom", "p3"]);
  assert.equal(S.whoOn("2027-01-03", P), "dad");             // Sunday, week A
  assert.equal(S.whoOn("2027-01-10", P), "mom");             // Sunday, week B
  assert.equal(S.whoOn("2027-01-09", P), null);              // Saturday: two parents hold it
  assert.equal(S.whoOn("2027-01-17", P), "dad");             // week A again
  assert.ok(S.hasCustody(P));
  assert.equal(S.isWeekB("2027-01-12", S.cycleFor("2027-01-12", true)), true);
  assert.equal(S.isWeekB("2027-01-12", S.cycleFor("2027-01-12", false)), false);
});

test("family dates: parse, format, sort, fall back to the data until one is saved", () => {
  assert.deepEqual(j(S.parseDate("05-06|b|דני")), { name: "דני", date: "05-06" });
  assert.deepEqual(j(S.parseDate("06-12|s|יום הנישואים")), { name: "יום הנישואים", date: "06-12", kind: "s" });
  for (const bad of ["02-30|b|x", "05-06|x|a", "05-06|b|", "5-06|b|a", "05-06b|a", "05-06|b|" + "x".repeat(33)]) assert.equal(S.parseDate(bad), null, bad);
  assert.equal(S.formatDate({ name: "סבתא", date: "02-29", kind: "b" }), "02-29|b|סבתא");
  const col = { setup: { value: "mf|none|2027-01-08||" }, db: { value: "12-01|b|ב" }, da1234: { value: "03-05|s|יום" }, dzz99: null, bad: { value: "01-01|b|x" } };
  assert.deepEqual(j(S.familyDates(col).map((d: any) => d.id)), ["da1234"]);
  assert.deepEqual(j(S.familyDates({}, [{ name: "x", date: "01-01" }])), [{ name: "x", date: "01-01" }]);
  const up = S.upcomingDates({ birthdays: [{ name: "דני", date: "05-06" }, { name: "יום הנישואים", date: "06-12", kind: "s" }] }, "2027-01-02");
  assert.deepEqual(j(up.birthdays.map((b: any) => b.name)), ["יום הולדת לדני", "יום הנישואים"]);
  assert.equal(S.calendarEvents({ birthdays: [{ name: "יום הנישואים", date: "06-12", kind: "s" }] }, "2027-01-02")[0].title, "יום הנישואים");
});

test("old encrypted dates move into the family channel once, with stable ids", () => {
  const list = [{ name: "דני", date: "05-06" }, { name: "רוני", date: "09-21" }];
  const once = importDates({}, list, 1), twice = importDates(once, list, 2);
  assert.deepEqual(once, twice);
  assert.equal(Object.keys(once).length, 2);
  for (const [id, e] of Object.entries(once)) { assert.ok(S.isDateId(id)); assert.ok(S.parseDate(e.value)); assert.equal(e.done, true); }
  const kept = importDates({ [Object.keys(once)[0]]: { done: false, time: 5 } }, list, 9);      // a later removal stays removed
  assert.equal(kept[Object.keys(once)[0]].done, false);
});

test("the family channel is for parents only; a child's view gets the setup, not the channel", async () => {
  const kids = [{ id: "kid1", name: "דני", dated: [], tt: {} }];
  const docs = { "snap/current": { kids, status: "ok", parents: [{ name: "נועה", mask: 5 }], cycle: "2027-01-03", birthdays: [{ name: "x", date: "01-01" }] } };
  const box = await sealFamily({ docs, meta: {} }, "pw");
  const parent = await open(box, "pw");
  assert.match(parent.meta.family.token, /^[0-9a-f]{64}$/);
  assert.deepEqual(familyChannel({ inboxSecret: parent.meta.inboxSecret }), parent.meta.family);   // same secret, same channel
  const child = await open(box.views.kid1, parent.meta.invites.kid1.secret);
  assert.deepEqual(child.docs["snap/current"].parents, [{ name: "נועה", mask: 5 }]);
  assert.equal(child.docs["snap/current"].cycle, "2027-01-03");
  assert.equal(child.meta.family, undefined);
  assert.equal(JSON.stringify(child.meta).includes(parent.meta.family.token), false);
});

test("grades sheet: by subject, averages of numeric grades only", () => {
  const g = S.gradesSummary([{ date: "2026-12-01", subject: "מתמטיקה", event: "מבחן", grade: "95" }, { date: "2026-09-10", subject: "מתמטיקה", event: "בוחן", grade: "80" },
    { date: "2026-11-01", subject: "אנגלית", event: "עבודה", grade: "עבר" }]);
  assert.equal(g.avg, 88); assert.equal(g.n, 3);
  assert.deepEqual(j(g.subjects.map((s: any) => [s.subject, s.avg, s.items[0].grade])), [["אנגלית", null, "עבר"], ["מתמטיקה", 88, "95"]]);
});
