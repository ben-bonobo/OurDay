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
