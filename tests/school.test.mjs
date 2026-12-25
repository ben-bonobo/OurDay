import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const ctx = { TextEncoder, Date, encodeURIComponent };
runInNewContext(readFileSync("public/school.js", "utf8"), ctx);
const { custodyOn, findDate, upcomingTests, streak, toIcs } = ctx.OurDaySchool;

test("custody follows the shared-parenting pattern and the synced anchor", () => {
  // Thu 3.12.2026 Dad, Fri–Sat 4–5.12 Mom (default anchor 27.11 is a Dad weekend)
  assert.equal(custodyOn("2026-12-03"), "dad");
  assert.equal(custodyOn("2026-12-04"), "mom");
  assert.equal(custodyOn("2026-12-05"), "mom");
  assert.equal(custodyOn("2026-12-10"), "mom");
  assert.equal(custodyOn("2026-12-11"), "dad");
  assert.equal(custodyOn("2026-12-07"), "dad");      // Monday
  assert.equal(custodyOn("2026-12-06"), "mom");      // Sunday
  // A new anchor one week later flips the alternating days; a non-Friday anchor is ignored.
  assert.equal(custodyOn("2026-12-11", "2026-12-04"), "mom");
  assert.equal(custodyOn("2026-12-11", "2026-12-05"), "dad");
});

test("dates in teacher text resolve against the message date", () => {
  assert.equal(findDate("מבחן ב-3.1", "2026-12-20"), "2027-01-03");
  assert.equal(findDate("בוחן 15/12/26", "2026-12-01"), "2026-12-15");
  assert.equal(findDate("שעה 10:30", "2026-12-01"), null);
  assert.equal(findDate("31.2", "2026-12-01"), null);
});

test("upcoming tests come from plans and dated homework, once each", () => {
  const kids = [{ id: "gil", name: "גיל", dated: [
    { kind: "plan", date: "2026-12-28", subject: "מתמטיקה", text: "מבחן בשברים" },
    { kind: "hw", date: "2026-12-27", given: "2026-12-24", subject: "מתמטיקה", text: "ללמוד למבחן ב-28.12" },
    { kind: "hw", date: "2026-12-27", subject: "אנגלית", text: "ללמוד למבחן" },            // no date: skipped
    { kind: "plan", date: "2026-12-20", subject: "מדעים", text: "בוחן" },                   // past
    { kind: "plan", date: "2026-12-29", subject: "היסטוריה", text: "סיכום פרק" },           // not a test
  ] }];
  const t = upcomingTests(kids, "2026-12-25");
  assert.equal(t.length, 1);
  assert.equal(t[0].date, "2026-12-28");
  assert.equal(t[0].subject, "מתמטיקה");
});

test("the homework streak counts finished school days and forgives an unfinished today", () => {
  const dated = [
    { kind: "hw", date: "2026-12-21", key: "a" }, { kind: "hw", date: "2026-12-22", key: "b" },
    { kind: "hw", date: "2026-12-23", key: "c" }, { kind: "hw", date: "2026-12-24", key: "d" },
    { kind: "hw", date: "2026-12-24", key: "info", info: true }, { kind: "hw", date: "2026-12-25", key: "e" },
  ];
  const todo = x => !x.info;
  assert.equal(streak(dated, { b: 1, c: 1, d: 1 }, "2026-12-25", todo), 3);
  assert.equal(streak(dated, { b: 1, c: 1, d: 1, e: 1 }, "2026-12-25", todo), 4);
  assert.equal(streak(dated, { b: 1, d: 1 }, "2026-12-25", todo), 1);
});

test("calendar file has folded lines, escaped text and stable ids", () => {
  const ics = toIcs({
    holidays: [{ name: "חופשה, ארוכה", start: "2027-03-22", end: "2027-03-24" }, { name: "עבר", start: "2026-01-01", end: "2026-01-02" }],
    birthdays: [{ name: "סבתא", date: "02-29" }],
    tests: [{ kid: "gil", name: "גיל", date: "2026-12-28", subject: "מתמטיקה", text: "מבחן ".repeat(30) }],
  }, "2026-12-25", "20261225T060000Z");
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 3);
  assert.match(ics, /DTSTART;VALUE=DATE:20270322\r\nDTEND;VALUE=DATE:20270325/);
  assert.match(ics, /SUMMARY:חופשה\\, ארוכה/);
  assert.match(ics, /DTSTART;VALUE=DATE:20280229[\s\S]*?RRULE:FREQ=YEARLY/);
  for (const line of ics.split("\r\n")) assert.ok(new TextEncoder().encode(line).length <= 75, line);
  assert.equal(ics, toIcs({
    holidays: [{ name: "חופשה, ארוכה", start: "2027-03-22", end: "2027-03-24" }],
    birthdays: [{ name: "סבתא", date: "02-29" }],
    tests: [{ kid: "gil", name: "גיל", date: "2026-12-28", subject: "מתמטיקה", text: "מבחן ".repeat(30) }],
  }, "2026-12-25", "20261225T060000Z"));
});

test("the evening digest covers the next school day and stays short", () => {
  const { buildDigest, hwType, packFor } = ctx.OurDaySchool;
  assert.equal(hwType("עבדנו על פרק 3"), "info");
  assert.equal(hwType("מי שלא סיים להשלים עמוד 4"), "ifnot");
  assert.equal(packFor([{ subject: "חינוך גופני" }], [{ text: "ציוד: סרגל, מחוגה" }]).join("|"), "סרגל|מחוגה|בגדי ספורט ונעליים");
  const snap = {
    custody: { anchor: "2026-11-27" }, bells: [{ n: 1, start: "08:00", end: "08:45" }, { n: 2, start: "08:50", end: "09:35" }],
    holidays: [{ name: "ט״ו בשבט", start: "2027-01-26", end: "2027-01-26" }], birthdays: [{ name: "סבתא", date: "12-27" }],
    kids: [
      { id: "gil", name: "גיל כהן", tt: { "1": [{ n: 1, subject: "מתמטיקה" }, { n: 2, subject: "חינוך גופני" }] }, dated: [
        { kind: "hw", date: "2026-12-27", text: "לפתור עמוד 4" }, { kind: "hw", date: "2026-12-27", text: "עבדנו על שברים" },
        { kind: "plan", date: "2026-12-28", subject: "מתמטיקה", text: "מבחן" }] },
      { id: "libby", name: "ליבי", tt: {}, dated: [] },
    ],
  };
  // Friday evening → Sunday
  assert.equal(buildDigest(snap, "2026-12-25"), "OurDay · ביום ראשון, 27.12\nאצל אמא\nגיל: עד 09:35 · שיעורי בית 1 · לתיק: בגדי ספורט ונעליים\nמבחן במתמטיקה (גיל) ב־28.12\nיום הולדת לסבתא 🎂");
  assert.equal(buildDigest(snap, "2027-01-25"), "OurDay · מחר, 26.1\nט״ו בשבט: אין לימודים");
  assert.equal(buildDigest(snap, "2026-12-27"), null);   // Monday: nobody has lessons
});
