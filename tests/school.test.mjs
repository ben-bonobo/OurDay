import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const ctx = { TextEncoder, Date, encodeURIComponent, URLSearchParams };
runInNewContext(readFileSync("public/school.js", "utf8"), ctx);
const { custodyOn, findDate, upcomingTests, upcomingDates, streak, toIcs } = ctx.OurDaySchool;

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

test("Google Calendar links fill Google's own add-event screen, one per date, with stable ids", () => {
  const { calendarEvents, googleCalendarUrl } = ctx.OurDaySchool;
  const data = {
    holidays: [{ name: "חנוכה", start: "2026-12-27", end: "2027-01-01" }, { name: "עבר", start: "2026-01-01" }],
    birthdays: [{ name: "ליבי", date: "03-10" }],
    tests: [{ kid: "gil", name: "גיל", date: "2026-12-28", subject: "מתמטיקה", text: "שברים & עשרוניים" }],
  };
  const ev = calendarEvents(data, "2026-12-25");
  assert.equal(ev.map(e => e.kind).join(), "hol,test,bday");              // by date, past holiday dropped
  assert.equal(ev[0].end, "2027-01-02");                                           // end is exclusive
  assert.equal(calendarEvents(data, "2026-12-25").map(e => e.id).join(), ev.map(e => e.id).join());
  const hol = new URL(googleCalendarUrl(ev[0]));
  assert.equal(hol.origin + hol.pathname, "https://calendar.google.com/calendar/render");
  assert.equal(hol.searchParams.get("action"), "TEMPLATE");
  assert.equal(hol.searchParams.get("text"), "חנוכה");
  assert.equal(hol.searchParams.get("dates"), "20261227/20270102");
  assert.equal(hol.searchParams.get("recur"), null);
  const test = new URL(googleCalendarUrl(ev[1]));
  assert.equal(test.searchParams.get("text"), "מבחן במתמטיקה · גיל");
  assert.equal(test.searchParams.get("details"), "שברים & עשרוניים\n\nנוסף מ-OurDay");
  const bday = new URL(googleCalendarUrl(ev[2]));
  assert.equal(bday.searchParams.get("dates"), "20270310/20270311");
  assert.equal(bday.searchParams.get("recur"), "RRULE:FREQ=YEARLY");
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

test("upcoming dates split into tests, holidays and birthdays", () => {
  const snap = {
    holidays: [{ start: "2026-12-14", end: "2026-12-22", name: "חנוכה" }, { start: "2027-03-23", name: "פורים" },
               { start: "2026-12-24", end: "2027-01-02", name: "חופשה" }, { start: "2026-11-01", name: "עבר" }],
    birthdays: [{ date: "12-30", name: "דנה" }, { date: "01-05", name: "יואב" }, { date: "02-29", name: "נועם" }],
  };
  const tests = [{ kid: "a", name: "דנה", date: "2026-12-28", subject: "מתמטיקה" }];
  const d = upcomingDates(snap, "2026-12-25", tests, true);
  assert.deepEqual(d.holidays.map(h => h.name), ["חופשה", "פורים"]);
  assert.deepEqual(d.birthdays.map(b => b.start), ["2026-12-30", "2027-01-05", "2028-02-29"]);
  assert.equal(d.birthdays[0].name, "יום הולדת לדנה");
  assert.equal(d.tests[0].name, "מבחן במתמטיקה · דנה");
  const none = upcomingDates({}, "2026-12-25");
  assert.equal(none.tests.length + none.holidays.length + none.birthdays.length, 0);
});

test("what's new: only grades, behaviour notes and homework this device hasn't seen", () => {
  const { whatsNew, freshKeys } = ctx.OurDaySchool;
  const kids = [
    { id: "a", name: "דני כהן", dated: [
      { key: "a-h1", kind: "hw", date: "2026-12-30", subject: "חשבון", text: "לפתור עמ׳ 4" },
      { key: "a-h2", kind: "hw", date: "2026-12-31", subject: "תנ״ך", text: "למדנו פרק ב" },     // lesson recap: never new
      { key: "a-g1", kind: "grade", date: "2026-12-10", subject: "אנגלית", text: "מבחן · 92" },
      { key: "a-p1", kind: "plan", date: "2027-01-03", subject: "מדעים", text: "מבחן" },        // plans aren't news
    ] },
    { id: "b", name: "נועה", dated: [{ key: "b-e1", kind: "event", date: "2026-12-29", subject: "ספורט", text: "חיזוק", tone: "pos" }] },
  ];
  assert.deepEqual([...whatsNew(kids, null)], []);                                    // first visit shows nothing
  assert.deepEqual([...freshKeys(kids)].sort(), ["a-g1", "a-h1", "b-e1"]);
  const fresh = whatsNew(kids, ["a-h1"]);
  assert.deepEqual([...fresh.map(x => x.key)], ["a-g1", "b-e1"]);                          // grades first, then notes
  assert.equal(fresh[0].name, "דני");
  assert.equal(fresh[1].kid, "b");
  assert.deepEqual([...whatsNew(kids, new Set(freshKeys(kids)))], []);
});

test("family settings: ids from names, optional custody and pickup, nothing needed", () => {
  const { familyOf, kidId } = ctx.OurDaySchool;
  const none = familyOf(null);
  assert.equal(none.kids.length, 0); assert.equal(none.custody, null); assert.equal(none.pickup, null);
  assert.equal(kidId("נועה כהן", 0, none), "kid1");
  assert.equal(kidId("דני", 1, none), "kid2");
  const f = familyOf({ kids: [{ id: "noa", match: "נועה|noa", gender: "f" }, { id: "Bad Id", match: "x" }, { id: "dad" }, { id: "dan", match: "(" }],
    custody: { anchor: "2026-12-02" }, pickup: { by: "noa", of: "ghost" } });
  assert.deepEqual([...f.kids.map(k => k.id)], ["noa", "dan"]);       // bad and reserved ids dropped
  assert.equal(f.custody.anchor, "2026-11-27");                        // not a Friday: the default anchor
  assert.equal(f.pickup, null);                                        // pickup must name two known children
  assert.equal(kidId("נועה כהן", 1, f), "noa");
  assert.equal(kidId("דן", 0, f), "kid1");                             // a broken pattern never throws
});
