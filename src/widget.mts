// The small readable day file behind the Home screen widget: the next days' lessons, homework (with ticks),
// what to pack, tests and who has the kids. Nothing else leaves the encrypted bundle: no grades, behaviour
// notes, school messages, class, school code, links or keys. It goes to a private repo (scripts/widget-day.mts).
import "../public/school.js";
const School = (globalThis as any).OurDaySchool;

export const DAYS = 8;
const add = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const wd = (iso: string) => new Date(iso + "T12:00:00Z").getUTCDay();
const cut = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };

type Ticks = Record<string, Record<string, { done: boolean }>>;

export function buildWidgetDay(snap: any, ticks: Ticks, today: string, days = DAYS) {
  if (!snap?.kids?.length) return null;
  const bell = (n: number) => (snap.bells || []).find((b: any) => b.n === n) || {};
  // One row per lesson hour: [start, end, subject]; split groups share the row.
  const lessonsOf = (k: any, iso: string) => {
    const hours = new Map<number, string[]>();
    for (const l of k.tt?.[String(wd(iso) + 1)] || []) { const s = hours.get(l.n) || []; if (l.subject && !s.includes(l.subject)) s.push(l.subject); hours.set(l.n, s); }
    return [...hours.keys()].sort((x, y) => x - y).map(n => [bell(n).start || "", bell(n).end || "", cut(hours.get(n)!.join(" / "), 40)]);
  };
  const range = Array.from({ length: days }, (_, i) => add(today, i));
  return {
    v: 1, at: snap.updatedAt || null, ok: snap.status === "ok",
    days: range.map(d => {
      const hol = (snap.holidays || []).find((h: any) => h.start <= d && d <= (h.end || h.start));
      return {
        d, ...(snap.custody ? { home: School.custodyOn(d, snap.custody.anchor) } : {}), ...(hol ? { off: cut(hol.name, 40) } : {}),
        kids: snap.kids.map((k: any) => {
          const items = (k.dated || []).filter((x: any) => x.date === d);
          const raw = hol ? [] : (k.tt?.[String(wd(d) + 1)] || []);
          return {
            id: k.id, name: cut(String(k.name || "").split(" ")[0], 16), lessons: hol ? [] : lessonsOf(k, d),
            hw: items.filter((x: any) => x.kind === "hw" && School.hwType(x.text) !== "info").slice(0, 12)
              .map((x: any) => ({ s: cut(x.subject, 40), t: cut(x.text, 160), done: !!ticks[k.id]?.[x.key]?.done })),
            pack: School.packFor(raw, items.filter((x: any) => x.kind === "plan")).slice(0, 6),
          };
        }),
      };
    }),
    tests: School.upcomingTests(snap.kids, today).slice(0, 8).map((t: any) => ({ d: t.date, kid: t.kid, s: cut(t.subject, 40) })),
  };
}

// Writes the file as the text of one release ("day") of the private repo. A release text is replaced in place,
// so no history of past days builds up. Refuses to write to a repo that anyone else can read.
export async function publishDay(day: unknown, o: { token: string; repo: string; fetch?: typeof fetch }) {
  const f = o.fetch ?? fetch;
  const gh = (path: string, init: RequestInit = {}) => f("https://api.github.com/repos/" + o.repo + path, {
    ...init, signal: AbortSignal.timeout(20000),
    headers: { authorization: "Bearer " + o.token, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "ourday-widget" },
  });
  const repo = await gh("");
  if (!repo.ok) throw new Error("repo " + repo.status);
  if ((await repo.json()).private !== true) throw new Error("repo is not private");
  const body = JSON.stringify(day).replace(/@/g, "\\u0040");   // never a mention
  const old = await gh("/releases/tags/day");
  if (!old.ok && old.status !== 404) throw new Error("read " + old.status);
  const r = old.ok ? await gh("/releases/" + (await old.json()).id, { method: "PATCH", body: JSON.stringify({ body }) })
    : await gh("/releases", { method: "POST", body: JSON.stringify({ tag_name: "day", name: "OurDay widget data", body }) });
  if (!r.ok) throw new Error("write " + r.status);
}
