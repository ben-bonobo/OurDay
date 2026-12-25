import { test } from "node:test";
import assert from "node:assert/strict";
import { runSync, nowStamp } from "../src/mashov.mts";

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
    const out = await runSync({ creds, snap: null, inbox: null, session: {} });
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
    const out = await runSync({ creds, snap: old, inbox: null, session: {} });
    assert.equal(out.result.ok, false);
    assert.equal(out.snap.status, "error");
    assert.deepEqual(out.snap.kids, old.kids);
    assert.equal(out.inbox, undefined);
  } finally { restore(); }
});

test("a rejected login is reported as a login failure", async () => {
  const restore = fakeMashov({ login: () => json({}, 401) });
  try {
    const out = await runSync({ creds, snap: null, inbox: null, session: {} });
    assert.equal(out.result.ok, false);
    assert.equal(out.result.status, "login");
    assert.equal(out.snap.status, "login");
  } finally { restore(); }
});
