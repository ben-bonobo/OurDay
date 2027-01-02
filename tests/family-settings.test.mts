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

test("family setup: every mode round-trips, labels and custody follow the choice", () => {
  for (const mode of Object.keys(S.FAMILY_MODES)) {
    const v = S.formatSetup({ mode, custody: "alt", anchor: "2027-01-08", a: "אמא מיכל", b: "אמא דנה" });
    assert.ok(v.length <= 40, v);
    const again = S.formatSetup(S.parseSetup(v));
    assert.equal(S.formatSetup(S.parseSetup(again)), again);
    if (S.FAMILY_MODES[mode].two) assert.equal(again, v);
  }
  const two = S.homesOf(S.parseSetup("ff|alt|2027-01-08|מיכל|דנה"));
  assert.deepEqual(j([two.slots, two.labels, two.custody]), [["dad", "mom"], { dad: "מיכל", mom: "דנה" }, { anchor: "2027-01-08" }]);
  assert.deepEqual(j(S.homesOf(S.parseSetup("mm|none|2027-01-08||")).labels), { dad: "אבא", mom: "אבא" });
  assert.equal(S.homesOf(S.parseSetup("mm|none|2027-01-08||")).custody, null);
  const mom = S.homesOf(S.parseSetup("f|alt|2027-01-08||"));          // one parent: no custody days, one home
  assert.deepEqual(j([mom.slots, mom.labels.mom, mom.custody]), [["mom"], "אמא", null]);
  assert.equal(S.homesOf(S.parseSetup("tog|alt|2027-01-08||")).custody, null);
  assert.equal(S.parseSetup("xx|alt|2027-01-08||"), null);
  assert.equal(S.parseSetup("mf|alt|2027-01-09||").anchor, S.DEFAULT_ANCHOR);   // not a Friday
  assert.equal(S.parseSetup("mf|alt|2027-01-08|a|b|c").b, "b");
  assert.equal(S.formatSetup({ mode: "mf", custody: "alt", anchor: "2027-01-08", a: "א|ב", b: "x".repeat(20) }).split("|").length, 5);
});

test("without a saved setup the data decides: custody from family.json means mom and dad", () => {
  assert.deepEqual(j(S.homesOf(null, { custody: { anchor: "2026-11-27" } }).custody), { anchor: "2026-11-27" });
  assert.equal(S.homesOf(null, {}).custody, null);
  assert.equal(S.homesOf(null, { homes: "ff|alt|2027-01-08|מיכל|דנה" }).labels.dad, "מיכל");
});

test("anchorFor makes the coming weekend the chosen home's", () => {
  for (const today of ["2027-01-03", "2027-01-07", "2027-01-08", "2027-01-09"]) {
    const fri = today === "2027-01-09" ? "2027-01-08" : today <= "2027-01-08" ? "2027-01-08" : "";
    for (const slot of ["dad", "mom"]) assert.equal(S.custodyOn(fri, S.anchorFor(today, slot)), slot, today + slot);
  }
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
  const docs = { "snap/current": { kids, status: "ok", homes: "ff|alt|2027-01-08|מיכל|דנה", birthdays: [{ name: "x", date: "01-01" }] } };
  const box = await sealFamily({ docs, meta: {} }, "pw");
  const parent = await open(box, "pw");
  assert.match(parent.meta.family.token, /^[0-9a-f]{64}$/);
  assert.deepEqual(familyChannel({ inboxSecret: parent.meta.inboxSecret }), parent.meta.family);   // same secret, same channel
  const child = await open(box.views.kid1, parent.meta.invites.kid1.secret);
  assert.equal(child.docs["snap/current"].homes, "ff|alt|2027-01-08|מיכל|דנה");
  assert.equal(child.meta.family, undefined);
  assert.equal(JSON.stringify(child.meta).includes(parent.meta.family.token), false);
});
