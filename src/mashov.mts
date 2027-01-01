// Mashov -> OurDay sync. Port of the earlier Python engine (same output shape and item keys).
// Reuses the saved session (cookies + CSRF + fixed deviceUuid) and logs in again only when it is
// rejected, so Mashov's "new device" email is not sent every night. Opens every inbox conversation so
// OurDay can show it, which marks unread ones read in Mashov (OurDay keeps its own read status).
import { createHash, randomUUID } from "node:crypto";

const B = "https://web.mashov.info/api/";
const PAST = 14, AHEAD = 30;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36";

export type Creds = { semel: number; username: string; password: string };
type Kid = { guid: string; name: string; cls: string };
export type Session = { cookies?: Record<string, string>; csrf?: string; deviceUuid?: string; year?: number; kids?: Kid[]; savedAt?: string };
// kidId: names each child from its Mashov name and place (family.json via OurDaySchool.kidId); default kid1, kid2…
export type SyncIn = { creds: Creds | null; snap: any; inbox: any; session: Session; kidId?: (name: string, i: number) => string };
export type SyncOut = { snap?: any; inbox?: any; session?: Session; result: Record<string, unknown> };

class Fail extends Error { status: string; note: string; constructor(status: string, note: string) { super(note); this.status = status; this.note = note; } }
class Net extends Error {}

const py = (v: unknown) => v === null || v === undefined ? "None" : v === true ? "True" : v === false ? "False" : String(v);
const h12 = (...a: unknown[]) => createHash("sha1").update(a.map(py).join("|"), "utf8").digest("hex").slice(0, 12);
const day = (s?: string | null) => (s || "").slice(0, 10) || null;
// Israel wall-clock time, summer time included. Dates below read it with getUTC*.
const IL = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const ilOffsetMin = (d = new Date()) => {
  const p = Object.fromEntries(IL.formatToParts(d).map(x => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000) / 60000);
};
const ilNow = (d = new Date()) => new Date(d.getTime() + ilOffsetMin(d) * 60e3);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
export const nowStamp = (d = new Date()) => {
  const off = ilOffsetMin(d), a = Math.abs(off);
  return ilNow(d).toISOString().slice(0, 19) + (off < 0 ? "-" : "+") + String(Math.floor(a / 60)).padStart(2, "0") + ":" + String(a % 60).padStart(2, "0");
};
const unescapeHtml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return isFinite(n) ? String.fromCodePoint(n) : m; }
  return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " } as Record<string, string>)[e.toLowerCase()] ?? m;
});
function textOf(h?: string | null) {
  const x = (h || "").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n");
  const t = unescapeHtml(x.replace(/<[^>]+>/g, "")).replace(/ /g, " ");
  return t.split(/\r?\n/).map(l => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export class Client {
  cookies: Record<string, string>; csrf: string;
  constructor(cookies?: Record<string, string>, csrf?: string) { this.cookies = { ...(cookies || {}) }; this.csrf = csrf || ""; }
  private headers(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json", Origin: "https://web.mashov.info",
      Referer: "https://web.mashov.info/students/main", "User-Agent": UA };
    const c = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ");
    if (c) h.Cookie = c;
    if (this.csrf) h["X-Csrf-Token"] = this.csrf;
    return h;
  }
  private keep(r: Response) {
    for (const sc of r.headers.getSetCookie?.() || []) {
      const [pair] = sc.split(";"); const i = pair.indexOf("=");
      if (i > 0) this.cookies[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
    }
  }
  async req(method: string, path: string, body?: unknown, timeout = 40000) {
    try {
      const r = await fetch(B + path, { method, headers: this.headers(), body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
      this.keep(r); return r;
    } catch (e) { throw new Net(String((e as Error)?.message || e).slice(0, 200)); }
  }
}

export async function login(cr: Creds, year: number, dev: string) {
  const s = new Client();
  const r = await s.req("POST", "login", { semel: Number(cr.semel), year, username: cr.username, password: cr.password,
    IsBiometric: false, appName: "info.mashov.students", apiVersion: "4.20250101", appVersion: "4.20250101", appBuild: "4.20250101",
    deviceUuid: dev, devicePlatform: "chrome", deviceManufacturer: "win", deviceModel: "desktop", deviceVersion: "120" }, 30000);
  if (r.headers.get("reason") === "changepass") throw new Fail("login", "משו״ב דורש החלפת סיסמה.");
  if (r.status === 401 || r.status === 403) throw new Fail("login", `פרטי ההתחברות נדחו (${r.status}).`);
  if (r.status !== 200) throw new Fail("error", `התחברות נכשלה (${r.status}).`);
  s.csrf = r.headers.get("x-csrf-token") || "";
  const j: any = await r.json();
  const kids: Kid[] = (j?.accessToken?.children || []).map((c: any) => ({ guid: c.childGuid, name: c.privateName || "", cls: `${c.classCode ?? ""}${c.classNum ?? ""}` }));
  return { s, kids };
}

export async function runSync({ creds: cr, snap: old0, inbox: oldbox0, session: st0, kidId }: SyncIn): Promise<SyncOut> {
  const old = old0 || {}, oldbox = oldbox0 || {}, st = st0 || {};
  const now = ilNow(); const today = isoDay(now);
  const year = now.getUTCMonth() + 1 >= 9 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  const dev = st.deviceUuid || randomUUID();
  const res: Record<string, unknown> = { relogin: false };
  try {
    if (!cr || !cr.username || !cr.password) throw new Fail("login", "חסרים פרטי משו״ב.");
    let s: Client | null = null; let kids = st.kids;
    if (st.cookies && kids?.length && st.year === year) {
      s = new Client(st.cookies, st.csrf);
      if ((await s.req("GET", `students/${kids[0].guid}/timetable`, undefined, 30000)).status !== 200) s = null;
    }
    if (!s) { const l = await login(cr, year, dev); s = l.s; kids = l.kids; res.relogin = true; }
    const S = s; const K = kids || [];
    // core = timetable, homework, holidays: a server error there keeps yesterday's data instead of publishing an empty day.
    const get = async (p: string, d: any = null, core = false) => {
      const r = await S.req("GET", p);
      if (r.status === 401) throw new Fail("error", "החיבור פג באמצע הסנכרון.");
      if (core && r.status >= 500) throw new Fail("error", `משו״ב החזיר שגיאה (${r.status}).`);
      if (r.status !== 200) return d;                        // 403 = feature off at this school
      try { return await r.json(); } catch { if (core) throw new Fail("error", "משו״ב החזיר תשובה לא תקינה."); return d; }
    };

    const holidays = ((await get("holidays", [], true)) || []).map((h: any) => ({ name: String(h.hollyDayName || "").trim(), start: day(h.startDate), end: day(h.endDate) }))
      .sort((a: any, b: any) => String(a.start).localeCompare(String(b.start)));
    let bells = ((await get("bells", [])) || []).map((b: any) => ({ n: b.lessonNumber || b.lesson, start: String(b.startTime || "").slice(0, 5), end: String(b.endTime || "").slice(0, 5) }));
    if (!bells.length || !bells.every((b: any) => b.n && b.start)) bells = old.bells || [];
    const isHol = (iso: string) => holidays.some((h: any) => h.start <= iso && iso <= (h.end || h.start));
    const lo = addDays(today, -PAST), hi = addDays(today, AHEAD);

    const oldkey = new Map<string, string>();       // keep old keys for unchanged items so "done" ticks survive
    const ok = (...a: unknown[]) => JSON.stringify(a);
    for (const k of old.kids || []) for (const x of k.dated || []) oldkey.set(ok(k.id, x.kind, x.subject ?? null, x.text ?? null, x.given || x.date), x.key);

    const outKids: any[] = []; const used = new Set<string>();
    for (const [i, k] of K.entries()) {
      const kid = kidId?.(k.name, i) || `kid${i + 1}`;
      const G = `students/${k.guid}/`;
      const ttRaw: any[] = (await get(G + "timetable", [], true)) || [];
      const subj: Record<string, string> = {};
      for (const t of ttRaw) subj[t.groupDetails.groupId] = String(t.groupDetails.subjectName || "").trim();
      const tt: Record<string, any[]> = {};
      for (const t of ttRaw) { const x = t.timeTable; (tt[String(x.day)] ||= []).push({ n: x.lesson, g: x.groupId, subject: subj[x.groupId] }); }
      for (const d of Object.values(tt)) d.sort((a, b) => a.n - b.n);
      const gdays = new Map<number, Set<number>>();
      for (const [d, ls] of Object.entries(tt)) for (const l of ls) { if (!gdays.has(l.g)) gdays.set(l.g, new Set()); gdays.get(l.g)!.add(Number(d)); }
      const nextLesson = (g: number, given: string) => {      // due date = next school day this group meets
        for (let n = 1; n < 22; n++) { const iso = addDays(given, n); const wd = new Date(iso + "T12:00:00Z").getUTCDay() + 1; // Sun=1
          if (gdays.get(g)?.has(wd) && !isHol(iso)) return iso; }
        return given;
      };
      const dated: any[] = [];
      const add = (kind: string, date: string | null, subject: string, text: string, o: { tone?: string; given?: string | null; lesson?: unknown; raw: unknown[] }) => {
        if (!date || !text || !(lo <= date && date <= hi)) return;
        const key = oldkey.get(ok(kid, kind, subject, text, o.given || date)) || `${kid}-${kind !== "event" ? kind[0] : "b"}${h12(...o.raw)}`;
        if (used.has(key)) return; used.add(key);
        const x: any = { date, key, kind, subject, text };
        if (o.tone) x.tone = o.tone;
        if (o.given) { x.given = o.given; x.inferred = true; }
        if (o.lesson !== undefined && o.lesson !== null) x.lesson = o.lesson;
        dated.push(x);
      };
      for (const h of (await get(G + "homework", [], true)) || []) {
        const given = day(h.lessonDate); if (!given) continue;
        const txt = String(h.homework || "").split(/\r?\n/).map((p: string) => p.trim()).filter(Boolean).join(" · ");
        add("hw", nextLesson(h.groupId, given), String(h.subjectName || subj[h.groupId] || "").trim(), txt, { given, raw: ["hw", h.groupId, given, h.lesson, txt] });
      }
      for (const b of (await get(G + "behave", [])) || []) {
        const name = String(b.achvaName || "").trim();
        add("event", day(b.lessonDate), String(b.subject || "").trim(), name, { tone: name.startsWith("חיזוק חיובי") ? "pos" : "neg",
          raw: ["b", b.lessonId, b.eventCode, b.timestamp, b.groupId] });
      }
      for (const g of (await get(G + "grades", [])) || []) {
        if (g.grade === null || g.grade === undefined) continue;
        add("grade", day(g.eventDate), String(g.subjectName || "").trim(), `${String(g.gradingEvent || g.gradeType || "").trim()} · ${g.grade}`,
          { tone: "info", raw: ["g", g.id, g.gradingEventId, g.groupId] });
      }
      for (const p of (await get(G + "lessons/plans", [])) || []) {
        const txt = String(p.plan || "").split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean).join(" · ");
        add("plan", day(p.lessondate), subj[p.groupid] || "", txt, { lesson: p.lesson, raw: ["p", p.groupid, p.lessondate, p.lesson] });
      }
      const kindOrd = (a: any, b: any) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0;
      dated.sort(kindOrd);
      outKids.push({ id: kid, name: k.name, cls: k.cls, tt, dated, _guid: k.guid });
    }

    // inbox: fetch the body of every new or uncached conversation, so each message opens in OurDay.
    // Opening an unread one marks it read in Mashov; OurDay's own read status (inboxRead) is separate.
    const cache = new Map<string, any>(); for (const m of oldbox.messages || []) if (m.cid) cache.set(m.cid, m);
    const msgs: any[] = [];
    for (const c of (await get("mail/inbox/conversations?skip=0&take=30", [])) || []) {
      const cid = c.conversationId, m0 = (c.messages || [{}])[0] || {}, o = cache.get(cid) || {};
      const m: any = { cid, key: o.key || "m" + h12(cid), date: day(c.sendTime), subject: String(c.subject || "").trim(), files: !!c.hasAttachments,
        from: String(m0.senderName || "").replace(/^[^/]*\//, "").trim(), unread: !!c.isNew };
      let body: string | null = c.isNew ? null : (o.body ?? null);   // new = unread or a new reply: read it again
      if (body === null) {
        const full = (await get("mail/conversations/" + cid, {})) || {};
        body = (full.messages || []).filter((x: any) => x.body).map((x: any) => textOf(x.body)).join("\n\n") || o.body || null;
      }
      if (body) m.body = body.slice(0, 3000);
      msgs.push(m);
    }
    const board: any[] = []; const seen = new Set<string>();
    for (const k of outKids) for (const e of (await get(`students/${k._guid}/messageBoard`, [])) || []) {
      const t = textOf(e.eventtext);
      if (!t || seen.has(t) || (day(e.expirationDate || "9999") || "9999") < today) continue;
      seen.add(t); const link = /href="([^"]+)"/.exec(e.eventtext || "");
      const b: any = { board: true, date: null, from: "לוח מודעות", key: "n" + h12(t), subject: t, unread: false };
      const href = link ? unescapeHtml(link[1]).trim() : "";
      if (/^https?:\/\//i.test(href)) b.link = href;          // never javascript: or data: links from the board
      board.push(b);
    }
    for (const k of outKids) delete k._guid;

    const stamp = nowStamp();
    const snap = { v: 2, source: "mashov", status: "ok", note: "", semel: Number(cr.semel), updatedAt: stamp, bells, holidays, kids: outKids };
    Object.assign(res, { ok: true, kids: Object.fromEntries(outKids.map(k => [k.id, k.dated.length])), messages: msgs.length, board: board.length });
    return { snap, inbox: { updatedAt: stamp, messages: [...msgs, ...board] },
      session: { cookies: S.cookies, csrf: S.csrf, deviceUuid: dev, year, kids: K, savedAt: stamp }, result: res };
  } catch (e) {
    if (e instanceof Fail) {
      const snap = Object.keys(old).length ? { ...old } : { v: 2, kids: [], bells: [], holidays: [] };
      Object.assign(snap, { status: e.status, note: e.note, source: "mashov", updatedAt: (snap as any).updatedAt || nowStamp() });
      Object.assign(res, { ok: false, status: e.status, note: e.note });
      return { snap, result: res };
    }
    Object.assign(res, { ok: false, status: "network", note: String((e as Error)?.message || e).slice(0, 200) }); // transient: snap untouched
    return { result: res };
  }
}
