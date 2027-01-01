import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shrink } from "../scripts/schools.mjs";
import "../public/school.js";
const { schoolSearch } = globalThis.OurDaySchool;

const L = [[441451, 'חט"ב היובל - ראש העין'], [140855, 'חט"ב היובל - מבשרת'], [484022, "בית חינוך אסף - ראש העין"], [440495, "תיכון דתי עתיד ראש העין"]];

test("school search: words in any order, quotes ignored, code by digits", () => {
  assert.deepEqual(schoolSearch(L, "חטב היובל ראש").map(s => s[0]), [441451]);
  assert.deepEqual(schoolSearch(L, 'חט״ב היובל').map(s => s[0]), [441451, 140855]);
  assert.deepEqual(schoolSearch(L, "העין אסף").map(s => s[0]), [484022]);
  assert.deepEqual(schoolSearch(L, "4404").map(s => s[0]), [440495]);
  assert.deepEqual(schoolSearch(L, "ראש העין").map(s => s[0]), [441451, 484022, 440495]);
  assert.deepEqual(schoolSearch(L, "  "), []);
  assert.equal(schoolSearch(L, "ה", 2).length, 2);
});

test("school list: current schools only, quotes trimmed, closing ones last, no duplicates", () => {
  const out = shrink([
    { semel: 2, name: '"אורנים- שח"ף"', years: [2026, 2027] },
    { semel: 1, name: "עד תשפו - תיכון ישן", years: [2026] },
    { semel: 3, name: "סגור מזמן", years: [2019, 2020] },
    { semel: 2, name: "כפול", years: [2027] },
    { semel: "x", name: "שבור" },
    { semel: 4, name: '"פתיחה בלי סגירה', years: [2027] },
  ], 2027);
  assert.deepEqual(out, [[2, 'אורנים- שח"ף'], [4, "פתיחה בלי סגירה"], [1, "עד תשפו - תיכון ישן"]]);
});

test("the committed school list is usable", () => {
  const list = JSON.parse(readFileSync(new URL("../public/schools.json", import.meta.url)));
  assert.ok(list.length > 1000);
  assert.ok(list.every(s => Number.isInteger(s[0]) && typeof s[1] === "string" && s[1]));
});

test("behaviour summary: grouped by Mashov's own names, notes first, praise after, only recent days", () => {
  const { behaviorSummary } = globalThis.OurDaySchool;
  const e = (date, text, tone, subject) => ({ kind: "event", date, text, tone, subject });
  const kids = [{ id: "a", name: "א", dated: [
    e("2027-01-01", "איחור", "neg", "חשבון"), e("2026-12-30", "איחור", "neg", "אנגלית"), e("2026-12-31", "חיזוק חיובי - השתתפות", "pos", "מדעים"),
    e("2026-12-29", "חוסר ציוד", "neg"), e("2026-12-10", "הפרעה", "neg"), { kind: "hw", date: "2027-01-01", text: "x" }] },
    { id: "b", name: "ב", dated: [] }];
  const out = behaviorSummary(kids, "2027-01-01");
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].items.map(i => [i.text, i.n, i.pos]), [["איחור", 2, false], ["חוסר ציוד", 1, false], ["חיזוק חיובי - השתתפות", 1, true]]);
  assert.deepEqual(out[0].items[0].subjects, ["חשבון", "אנגלית"]);
  assert.equal(out[0].items[0].last, "2027-01-01");
});

test("two Mashov logins (two schools) merge into one day, each child with its own bells and school", () => {
  const { mergeAccounts, accountKidId } = globalThis.OurDaySchool;
  assert.deepEqual([accountKidId(0, 0), accountKidId(0, 1), accountKidId(1, 0), accountKidId(2, 1)], ["kid1", "kid2", "kidb1", "kidc2"]);
  const A = { snap: { semel: 111, status: "ok", updatedAt: "2027-01-01T10:00:00+02:00", bells: [{ n: 1, start: "08:00", end: "08:45" }],
    holidays: [{ name: "חנוכה", start: "2026-12-05" }], kids: [{ id: "kid1", name: "גיל" }, { id: "kid2", name: "ליבי" }] }, inbox: { messages: [{ key: "m1" }] } };
  const B = { snap: { semel: 222, status: "login", note: "משו״ב דחה", updatedAt: "2027-01-01T08:00:00+02:00", bells: [{ n: 1, start: "07:45", end: "08:30" }],
    holidays: [{ name: "חנוכה", start: "2026-12-05" }, { name: "טו בשבט", start: "2027-01-23" }], kids: [{ id: "kidb1", name: "נועה" }] }, inbox: { messages: [{ key: "m2" }] } };
  const m = mergeAccounts([A, B, { snap: null }]);
  assert.deepEqual(m.snap.kids.map(k => [k.id, k.semel, k.bells[0].start]), [["kid1", 111, "08:00"], ["kid2", 111, "08:00"], ["kidb1", 222, "07:45"]]);
  assert.deepEqual(m.snap.schools.map(s => [s.semel, s.kids.join(",")]), [[111, "kid1,kid2"], [222, "kidb1"]]);
  assert.equal(m.snap.holidays.length, 2);
  assert.equal(m.snap.updatedAt, "2027-01-01T08:00:00+02:00");
  assert.equal(m.snap.status, "login");
  assert.deepEqual(m.inbox.messages.map(x => x.key), ["m1", "m2"]);
  assert.equal(mergeAccounts([]), null);
  assert.equal(mergeAccounts([A]).snap.kids.length, 2);
});

test("the app changelog is newest first with short items", () => {
  const log = JSON.parse(readFileSync(new URL("../public/changelog.json", import.meta.url)));
  assert.ok(log.length >= 1);
  assert.deepEqual(log.map(v => v.v), [...log.map(v => v.v)].sort().reverse());
  assert.ok(log.every(v => v.title && v.items.length && v.items.every(x => typeof x === "string" && x.length < 90)));
});

test("the same child through two logins shows once", () => {
  const { mergeAccounts } = globalThis.OurDaySchool;
  const a = { snap: { semel: 1, kids: [{ id: "kid1", name: "גיל כהן", cls: "ו2" }] } }, b = { snap: { semel: 1, kids: [{ id: "kidb1", name: "גיל כהן", cls: "ו2" }, { id: "kidb2", name: "ליבי כהן", cls: "ג1" }] } };
  const m = mergeAccounts([a, b]);
  assert.deepEqual(m.snap.kids.map(k => k.id), ["kid1", "kidb2"]);
  assert.deepEqual(m.snap.schools.map(s => s.kids), [["kid1"], ["kidb2"]]);
});
