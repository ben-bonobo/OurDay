import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWidgetDay, publishDay } from "../src/widget.mts";

const snap = {
  status: "ok", updatedAt: "2026-12-27T00:05:00+02:00", semel: 123456, custody: { anchor: "2026-11-27" },
  bells: [{ n: 1, start: "08:00", end: "08:45" }, { n: 2, start: "08:50", end: "09:35" }, { n: 3, start: "10:00", end: "10:45" }],
  holidays: [{ name: "חופשה", start: "2026-12-29", end: "2026-12-29" }],
  kids: [{ id: "gil", name: "גיל נעמן", cls: "ו2",
    tt: { "1": [{ n: 2, subject: "מתמטיקה" }, { n: 1, subject: "מתמטיקה" }, { n: 3, subject: "אנגלית" }, { n: 3, subject: "חינוך גופני" }], "3": [{ n: 1, subject: "מדעים" }] },
    dated: [
      { kind: "hw", key: "a", date: "2026-12-27", subject: "אנגלית", text: "להשלים עמוד 12" },
      { kind: "hw", key: "b", date: "2026-12-27", subject: "מדעים", text: "למדנו על אנרגיה" },
      { kind: "plan", key: "c", date: "2026-12-28", subject: "מתמטיקה", text: "מבחן בשברים" },
      { kind: "grade", key: "d", date: "2026-12-27", subject: "מדעים", text: "SECRET 90" },
      { kind: "event", key: "e", date: "2026-12-27", subject: "מדעים", text: "SECRET note" },
    ] }],
};

test("the day file has lessons, homework with ticks, packing, tests and custody", () => {
  const out = buildWidgetDay(snap, { gil: { a: { done: true } } }, "2026-12-27")!;
  assert.equal(out.days.length, 8);
  const [sun, , tue] = out.days, kid = sun.kids[0];
  assert.equal(sun.home, "mom");
  assert.equal(out.days[1].home, "dad");
  assert.deepEqual(kid.lessons, [["08:00", "08:45", "מתמטיקה"], ["08:50", "09:35", "מתמטיקה"], ["10:00", "10:45", "אנגלית / חינוך גופני"]]);
  assert.deepEqual(kid.hw, [{ s: "אנגלית", t: "להשלים עמוד 12", done: true }]);
  assert.deepEqual([...kid.pack], ["בגדי ספורט ונעליים"]);
  assert.equal(tue.off, "חופשה");
  assert.deepEqual(tue.kids[0].lessons, []);
  assert.deepEqual(out.tests, [{ d: "2026-12-28", kid: "gil", s: "מתמטיקה" }]);
});

test("grades, notes, class, school code and family name stay out", () => {
  const s = JSON.stringify(buildWidgetDay(snap, {}, "2026-12-27"));
  for (const x of ["SECRET", "123456", "ו2", "נעמן"]) assert.ok(!s.includes(x), x);
});

const fake = (repo: object, release: number) => {
  const calls: string[] = [];
  const f = (async (url: string, init: any = {}) => {
    calls.push((init.method || "GET") + " " + url.replace("https://api.github.com/repos/o/w", ""));
    if (url.endsWith("/o/w")) return Response.json(repo);
    if (!init.method && release !== 200) return new Response("{}", { status: release });
    return Response.json({ id: 7 });
  }) as unknown as typeof fetch;
  return { f, calls };
};
test("the day file replaces one release, and is never written to a public repo", async () => {
  const a = fake({ private: true }, 200); await publishDay({}, { token: "t", repo: "o/w", fetch: a.f });
  assert.equal(a.calls.at(-1), "PATCH /releases/7");
  const b = fake({ private: true }, 404); await publishDay({}, { token: "t", repo: "o/w", fetch: b.f });
  assert.equal(b.calls.at(-1), "POST /releases");
  const c = fake({ private: false }, 200);
  await assert.rejects(publishDay({}, { token: "t", repo: "o/w", fetch: c.f }), /not private/);
  assert.equal(c.calls.length, 1);
});
