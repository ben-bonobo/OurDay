import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runSync, nowStamp } from "../src/mashov.mts";
import "../public/school.js";
const School = (globalThis as any).OurDaySchool, family = School.familyOf(JSON.parse(readFileSync("family.json", "utf8")));
const kidId = (name: string, i: number) => School.kidId(name, i, family);

const creds = { semel: 123456, username: "parent", password: "secret" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

// A fake Mashov: every route answers from `routes`; anything missing is a 404.
function fakeMashov(routes: Record<string, () => Response>) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    const path = String(url).replace("https://web.mashov.info/api/", "").split("?")[0];
    return (routes[path] || (() => json({}, 404)))();
  }) as typeof fetch;
  return () => { globalThis.fetch = real; };
}
const login = () => json({ accessToken: { children: [{ childGuid: "g1", privateName: "גיל", classCode: "ו", classNum: 2 }] } }, 200, { "x-csrf-token": "t" });
const base = {
  login,
  holidays: () => json([]),
  bells: () => json([{ lessonNumber: 1, startTime: "08:00:00", endTime: "08:45:00" }]),
  "students/g1/timetable": () => json([1, 2, 3, 4, 5].map(day => ({ timeTable: { day, lesson: 1, groupId: 7 }, groupDetails: { groupId: 7, subjectName: "מתמטיקה" } }))),
  "students/g1/homework": () => json([]),
  "students/g1/messageBoard": () => json([
    { eventtext: '<a href="javascript:alert(1)">לחצו</a> הודעה א', expirationDate: "2099-01-01" },
    { eventtext: '<a href="https://example.org/x">קישור</a> הודעה ב', expirationDate: "2099-01-01" },
  ]),
};

test("Israel timestamps follow summer time", () => {
  assert.equal(nowStamp(new Date("2026-12-25T10:00:00Z")), "2026-12-25T12:00:00+02:00");
  assert.equal(nowStamp(new Date("2026-07-15T21:30:00Z")), "2026-07-16T00:30:00+03:00");
});

test("a good night builds the day and drops unsafe board links", async () => {
  const restore = fakeMashov(base);
  try {
    const out = await runSync({ creds, snap: null, inbox: null, session: {}, kidId });
    assert.equal(out.result.ok, true);
    assert.equal(out.snap.status, "ok");
    assert.match(out.snap.updatedAt, /\+0[23]:00$/);
    assert.equal(out.snap.kids[0].id, "gil");
    assert.equal(out.snap.kids[0].tt["1"][0].subject, "מתמטיקה");
    const board = out.inbox.messages.filter((m: any) => m.board);
    assert.equal(board.length, 2);
    assert.deepEqual(board.map((m: any) => m.link ?? null).sort(), ["https://example.org/x", null].sort());
  } finally { restore(); }
});

test("a Mashov server error on the timetable keeps yesterday's data", async () => {
  const old = { v: 2, status: "ok", updatedAt: "2026-12-24T00:10:00+02:00", bells: [], holidays: [], kids: [{ id: "gil", tt: { "1": [{ n: 1, g: 7, subject: "מתמטיקה" }] }, dated: [] }] };
  const restore = fakeMashov({ ...base, "students/g1/timetable": () => json({}, 500) });
  try {
    const out = await runSync({ creds, snap: old, inbox: null, session: {}, kidId });
    assert.equal(out.result.ok, false);
    assert.equal(out.snap.status, "error");
    assert.deepEqual(out.snap.kids, old.kids);
    assert.equal(out.inbox, undefined);
  } finally { restore(); }
});

test("a rejected login is reported as a login failure", async () => {
  const restore = fakeMashov({ login: () => json({}, 401) });
  try {
    const out = await runSync({ creds, snap: null, inbox: null, session: {}, kidId });
    assert.equal(out.result.ok, false);
    assert.equal(out.result.status, "login");
    assert.equal(out.snap.status, "login");
  } finally { restore(); }
});

test("every inbox message opens in OurDay, read or unread in Mashov; new replies are read again", async () => {
  const conv = (id: string, isNew: boolean) => ({ conversationId: id, subject: "נושא " + id, sendTime: "2026-12-24T08:00:00", isNew, messages: [{ senderName: "מורים/רונית" }] });
  const opened: string[] = [];
  const body = (id: string) => () => { opened.push(id); return json({ messages: [{ body: "<p>תוכן " + id + "</p>" }] }); };
  const restore = fakeMashov({ ...base,
    "mail/inbox/conversations": () => json([conv("u1", true), conv("r1", false), conv("c1", false), conv("c2", true)]),
    "mail/conversations/u1": body("u1"), "mail/conversations/r1": body("r1"), "mail/conversations/c2": body("c2") });
  try {
    const old = { messages: [{ cid: "c1", key: "mold1", body: "שמור" }, { cid: "c2", key: "mold2", body: "ישן" }] };
    const out = await runSync({ creds, snap: null, inbox: old, session: {}, kidId });
    const by = Object.fromEntries(out.inbox.messages.filter((m: any) => m.cid).map((m: any) => [m.cid, m]));
    assert.equal(by.u1.body, "תוכן u1");          // unread in Mashov: still opened, so it shows in OurDay
    assert.equal(by.u1.unread, true);
    assert.equal(by.r1.body, "תוכן r1");
    assert.equal(by.c1.body, "שמור");             // cached and not new: not fetched again
    assert.equal(by.c2.body, "תוכן c2");          // a new reply in a cached conversation is fetched again
    assert.equal(by.c2.key, "mold2");             // keys stay stable, so OurDay's read marks still apply
    assert.deepEqual(opened.sort(), ["c2", "r1", "u1"]);
  } finally { restore(); }
});

test("teachers by subject come from the groups list, whatever it is missing", async () => {
  const restore = fakeMashov({ ...base, "students/g1/groups": () => json([
    { groupId: 7, subjectName: "מתמטיקה", groupTeachers: [{ teacherName: "רונית כהן" }, { teacherName: "רונית כהן" }] },
    { groupId: 8, groupName: "אנגלית ו2", teacherName: "דנה לוי" },
    { groupId: 9, subjectName: "מתמטיקה", groupTeachers: [{ teacherName: "יוסי" }] },
    { groupId: 10, subjectName: "ספורט" }, null,
  ]) });
  try {
    const out = await runSync({ creds, snap: null, inbox: null, session: {}, kidId });
    assert.deepEqual(out.snap.kids[0].teachers, [{ subject: "אנגלית ו2", names: ["דנה לוי"] }, { subject: "מתמטיקה", names: ["רונית כהן", "יוסי"] }]);
  } finally { restore(); }
  const r2 = fakeMashov(base);
  try { const out = await runSync({ creds, snap: null, inbox: null, session: {}, kidId }); assert.equal(out.snap.kids[0].teachers, undefined); } finally { r2(); }
});

test("a student's own login: the student is the one child", async () => {
  const restore = fakeMashov({ ...base,
    login: () => json({ credential: { userId: "a1b2c3d4-0000-1111-2222-333344445555" }, accessToken: { children: [], displayName: "ליבי כהן" } }, 200, { "x-csrf-token": "t" }),
    "students/a1b2c3d4-0000-1111-2222-333344445555/timetable": base["students/g1/timetable"] });
  try {
    const out = await runSync({ creds, snap: null, inbox: null, session: {} });
    assert.equal(out.result.ok, true);
    assert.equal(out.snap.kids.length, 1);
    assert.equal(out.snap.kids[0].name, "ליבי כהן");
    assert.equal(out.snap.kids[0].self, true);
    assert.equal(out.snap.kids[0].tt["1"][0].subject, "מתמטיקה");
  } finally { restore(); }
});

test("the result says whether Mashov's device key went out and came back, never the key itself", async () => {
  const restore = fakeMashov({ ...base, login: () => json({ accessToken: { children: [{ childGuid: "g1", privateName: "גיל" }] } }, 200, { "x-csrf-token": "t", devicepass: JSON.stringify({ k: "secret-device-key" }) }) });
  try {
    const a = await runSync({ creds, snap: null, inbox: null, session: {}, kidId });
    assert.deepEqual(a.result.device, { sent: false, got: true });
    assert.deepEqual(a.session.devicePass, { k: "secret-device-key" });
    assert.ok(!JSON.stringify(a.result).includes("secret-device-key"));
    const b = await runSync({ creds, snap: a.snap, inbox: a.inbox, session: { ...a.session, cookies: undefined }, kidId });
    assert.deepEqual(b.result.device, { sent: true, got: true });
  } finally { restore(); }
});

test("sign-in sends the device name Mashov's own site sends, not a random id, so it reads as one known device", async () => {
  const real = globalThis.fetch; const bodies: any[] = [];
  const restore = fakeMashov(base);
  const fake = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: any) => { if (String(url).endsWith("/login")) bodies.push(JSON.parse(init.body)); return (fake as any)(url, init); }) as any;
  try {
    const out = await runSync({ creds, snap: null, inbox: null, session: { deviceUuid: "0f0e0d0c-random-old-id" }, kidId });
    assert.equal(bodies[0].deviceUuid, "chrome");
    assert.equal(out.session?.deviceUuid, "chrome");
  } finally { globalThis.fetch = real; restore(); }
});

test("a temporary password: Mashov asks for a new one, and with it the sign-in goes on and says so", async () => {
  let changed: any = null;
  const real = globalThis.fetch;
  const restore = fakeMashov({ ...base, login: () => json({}, 403, { reason: "ChangePass" }), "user/password": () => login() });
  const fake = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: any) => { if (String(url).endsWith("/user/password")) changed = JSON.parse(init.body); return (fake as any)(url, init); }) as any;
  try {
    const ask = await runSync({ creds, snap: null, inbox: null, session: {}, kidId });
    assert.equal(ask.result.status, "changepass");
    assert.equal(changed, null);                                    // nothing changes without a new password
    const out = await runSync({ creds: { ...creds, newPassword: "NewPass-2027" }, snap: null, inbox: null, session: {}, kidId });
    assert.equal(out.result.ok, true);
    assert.equal(out.result.passwordChanged, true);
    assert.equal(changed.newPassword, "NewPass-2027");
    assert.equal(changed.password, creds.password);
    assert.equal(out.snap.kids.length, 1);
  } finally { globalThis.fetch = real; restore(); }
});

test("a new password Mashov refuses stays a change-password answer, with a hint", async () => {
  const restore = fakeMashov({ ...base, login: () => json({}, 403, { reason: "changepass" }), "user/password": () => json({}, 400) });
  try {
    const out = await runSync({ creds: { ...creds, newPassword: "x" }, snap: null, inbox: null, session: {}, kidId });
    assert.equal(out.result.status, "changepass");
    assert.match(String(out.result.note), /לא קיבל/);
  } finally { restore(); }
});

test("the grades sheet keeps the whole year, newest first", async () => {
  const restore = fakeMashov({ ...base, "students/g1/grades": () => json([
    { eventDate: "2026-09-10T00:00:00", subjectName: "מתמטיקה", gradingEvent: "בוחן", grade: 80, id: 1 },
    { eventDate: "2026-12-01T00:00:00", subjectName: "מתמטיקה", gradingEvent: "מבחן", grade: 95, id: 2 },
    { eventDate: "2026-11-01T00:00:00", subjectName: "אנגלית", gradingEvent: "עבודה", grade: "עבר", id: 3 },
    { eventDate: "2026-11-02T00:00:00", subjectName: "אנגלית", grade: null, id: 4 }]) });
  try {
    const out = await runSync({ creds, snap: null, inbox: null, session: {}, kidId });
    assert.deepEqual(out.snap.kids[0].grades.map((g: any) => g.date), ["2026-12-01", "2026-11-01", "2026-09-10"]);
    assert.deepEqual(out.snap.kids[0].grades[0], { date: "2026-12-01", subject: "מתמטיקה", event: "מבחן", grade: "95" });
  } finally { restore(); }
});
