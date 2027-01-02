// Generated from src/mashov.mts by scripts/build-mashov.mjs. Don't edit.
// Mashov -> OurDay sync. Port of the earlier Python engine (same output shape and item keys).
// Reuses the saved session (cookies + CSRF + fixed deviceUuid) and logs in again only when it is
// rejected, so Mashov's "new device" email is not sent every night. Opens every inbox conversation so
// OurDay can show it, which marks unread ones read in Mashov (OurDay keeps its own read status).
// No Node-only imports: the same file, with its types stripped (public/mashov.js), runs in a browser through the relay.

const B = "https://web.mashov.info/api/";
const PAST = 14, AHEAD = 30;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36";

// newPassword: only while Mashov asks to replace a temporary password ("ChangePass"); the next sign-in uses it as the password.
                                                                                                
                                                                       
// devicePass: the device key Mashov returns on login (header "devicePass"). Sent back on the next login, as Mashov's own
// app does, so Mashov knows the device (and, we expect, sends no new-device email).
                                                                                                                                                                    
// kidId: names each child from its Mashov name and place (family.json via OurDaySchool.kidId); default kid1, kid2…
// Where requests go. Default: straight to Mashov (Node, GitHub Actions). A browser can't send Mashov's cookies or Origin,
// so the phone version passes a transport to the relay (worker/relay.mjs), which adds them and keeps nothing.
                                                                                                                                                    
                                                                                                               
                                                                                                                                                          
                                                                                                      

class Fail extends Error { status        ; note        ; constructor(status        , note        ) { super(note); this.status = status; this.note = note; } }
class Net extends Error {}

const py = (v         ) => v === null || v === undefined ? "None" : v === true ? "True" : v === false ? "False" : String(v);
// SHA-1 of a UTF-8 string in plain code (item keys only, never security), so a browser makes the same keys as Node.
export function sha1hex(str        )         {
  const b = new TextEncoder().encode(str), l = b.length, n = ((l + 8) >> 6) + 1, w = new Uint32Array(n * 16), x = new Uint32Array(80);
  for (let i = 0; i < l; i++) w[i >> 2] |= b[i] << (24 - (i % 4) * 8);
  w[l >> 2] |= 0x80 << (24 - (l % 4) * 8);
  w[n * 16 - 1] = l * 8;
  let h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0;
  for (let j = 0; j < w.length; j += 16) {
    for (let t = 0; t < 16; t++) x[t] = w[j + t];
    for (let t = 16; t < 80; t++) { const v = x[t - 3] ^ x[t - 8] ^ x[t - 14] ^ x[t - 16]; x[t] = (v << 1) | (v >>> 31); }
    let a = h0, bb = h1, c = h2, d = h3, e = h4;
    for (let t = 0; t < 80; t++) {
      const f = t < 20 ? (bb & c) | (~bb & d) : t < 40 ? bb ^ c ^ d : t < 60 ? (bb & c) | (bb & d) | (c & d) : bb ^ c ^ d;
      const k = t < 20 ? 0x5A827999 : t < 40 ? 0x6ED9EBA1 : t < 60 ? 0x8F1BBCDC : 0xCA62C1D6;
      const tmp = (((a << 5) | (a >>> 27)) + f + e + k + x[t]) >>> 0;
      e = d; d = c; c = ((bb << 30) | (bb >>> 2)) >>> 0; bb = a; a = tmp;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + bb) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  return [h0, h1, h2, h3, h4].map(v => v.toString(16).padStart(8, "0")).join("");
}
const h12 = (...a           ) => sha1hex(a.map(py).join("|")).slice(0, 12);
const day = (s                ) => (s || "").slice(0, 10) || null;
// Israel wall-clock time, summer time included. Dates below read it with getUTC*.
const IL = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const ilOffsetMin = (d = new Date()) => {
  const p = Object.fromEntries(IL.formatToParts(d).map(x => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000) / 60000);
};
const ilNow = (d = new Date()) => new Date(d.getTime() + ilOffsetMin(d) * 60e3);
const isoDay = (d      ) => d.toISOString().slice(0, 10);
const addDays = (iso        , n        ) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
export const nowStamp = (d = new Date()) => {
  const off = ilOffsetMin(d), a = Math.abs(off);
  return ilNow(d).toISOString().slice(0, 19) + (off < 0 ? "-" : "+") + String(Math.floor(a / 60)).padStart(2, "0") + ":" + String(a % 60).padStart(2, "0");
};
const unescapeHtml = (s        ) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e        ) => {
  if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return isFinite(n) ? String.fromCodePoint(n) : m; }
  return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }                          )[e.toLowerCase()] ?? m;
});
function textOf(h                ) {
  const x = (h || "").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n");
  const t = unescapeHtml(x.replace(/<[^>]+>/g, "")).replace(/ /g, " ");
  return t.split(/\r?\n/).map(l => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export class Client {
  cookies                        ; csrf        ; transport            ;
  constructor(cookies                         , csrf         , transport            ) { this.cookies = { ...(cookies || {}) }; this.csrf = csrf || ""; this.transport = transport; }
  devicePass = "";   // set only for the login request
          headers()                         {
    const h                         = { "Content-Type": "application/json", Accept: "application/json", Origin: "https://web.mashov.info",
      Referer: "https://web.mashov.info/students/main", "User-Agent": UA };
    const c = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ");
    if (c) h.Cookie = c;
    if (this.csrf) h["X-Csrf-Token"] = this.csrf;
    if (this.devicePass) h.devicePass = this.devicePass;
    return h;
  }
          keep(r          ) {
    for (const sc of r.headers.getSetCookie?.() || []) {
      const [pair] = sc.split(";"); const i = pair.indexOf("=");
      if (i > 0) this.cookies[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
    }
  }
  async req(method        , path        , body          , timeout = 40000) {
    if (this.transport) {
      let a;
      try { a = await this.transport({ method, path, body, cookies: this.cookies, csrf: this.csrf, ...(this.devicePass ? { devicePass: this.devicePass } : {}) }); }
      catch (e) { throw new Net(String((e         )?.message || e).slice(0, 200)); }
      Object.assign(this.cookies, a.cookies || {});
      return new Response(a.status === 204 || a.status === 304 ? null : a.body, { status: a.status, headers: a.headers });
    }
    try {
      const r = await fetch(B + path, { method, headers: this.headers(), body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
      this.keep(r); return r;
    } catch (e) { throw new Net(String((e         )?.message || e).slice(0, 200)); }
  }
}

// The browser's way to Mashov: every request goes through the relay (worker/relay.mjs) at `url`.
export function relayTransport(url        , f               = fetch)            {
  return async q => {
    const r = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(q), signal: AbortSignal.timeout(45000) });
    if (r.status === 429) throw new Error("רגע, הרבה בקשות בבת אחת. ננסה שוב בעוד דקה.");
    if (!r.ok) throw new Error("החיבור למשו״ב לא הצליח כרגע. ננסה שוב עוד מעט.");
    return await r.json();
  };
}

export const DEVICE_NAME = "chrome";
export async function login(cr       , year        , dev        , transport            , devicePass          ) {
  const s = new Client(undefined, undefined, transport);
  if (devicePass) s.devicePass = JSON.stringify(devicePass);
  const body = { semel: Number(cr.semel), year, username: cr.username, password: cr.password,
    IsBiometric: false, appName: "info.mashov.students", apiVersion: "4.20250101", appVersion: "4.20250101", appBuild: "4.20250101",
    deviceUuid: dev, devicePlatform: "chrome", deviceManufacturer: "win", deviceModel: "desktop", deviceVersion: "120" };
  let r = await s.req("POST", "login", body, 30000), changed = false;
  // A temporary password (after "forgot password"): Mashov answers 403 with Reason "ChangePass" and wants a new one,
  // sent to user/password with the same details, as its own site does. That answer is a sign-in like any other.
  if (r.status === 403 && /^changepass$/i.test(r.headers.get("reason") || "")) {
    if (!cr.newPassword) throw new Fail("changepass", "משו״ב מבקש לבחור סיסמה חדשה (אחרי סיסמה זמנית).");
    r = await s.req("POST", "user/password", { ...body, newPassword: cr.newPassword, newPassword2: cr.newPassword }, 30000);
    if ([400, 403, 404].includes(r.status)) throw new Fail("changepass", "משו״ב לא קיבל את הסיסמה החדשה. אפשר לנסות סיסמה ארוכה יותר, בלי שם המשתמש בתוכה.");
    changed = r.status === 200;
  }
  if (r.status === 401 || r.status === 403) throw new Fail("login", `פרטי ההתחברות נדחו (${r.status}).`);
  if (r.status !== 200) throw new Fail("error", `התחברות נכשלה (${r.status}).`);
  s.devicePass = "";
  s.csrf = r.headers.get("x-csrf-token") || "";
  let pass          = devicePass, got = false;
  const dp = r.headers.get("devicepass");
  if (dp && dp.length > 4) { try { pass = JSON.parse(dp); got = true; } catch {} }
  const j      = await r.json();
  let kids        = (j?.accessToken?.children || []).map((c     ) => ({ guid: c.childGuid, name: c.privateName || "", cls: `${c.classCode ?? ""}${c.classNum ?? ""}` }));
  // A student's own login has no children: the student is the one child (Mashov's own web app reads students/<userId>/…).
  const uid = String(j?.credential?.userId || j?.accessToken?.userId || "");
  if (!kids.length && /^[0-9a-fA-F-]{8,40}$/.test(uid)) kids = [{ guid: uid, name: String(j?.accessToken?.displayName || "").trim() || "אני", cls: "", self: true }];
  return { s, kids, devicePass: pass, gotDevicePass: got, changed };
}

export async function runSync({ creds: cr, snap: old0, inbox: oldbox0, session: st0, kidId, transport }        )                   {
  const old = old0 || {}, oldbox = oldbox0 || {}, st = st0 || {};
  const now = ilNow(); const today = isoDay(now);
  const year = now.getUTCMonth() + 1 >= 9 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  // The device name Mashov's own website sends from Chrome ("chrome"), not a random id: a random id reads as a new
  // device on every sign-in, and Mashov mails a "new device" notice each time.
  const dev = DEVICE_NAME;
  const res                          = { relogin: false };
  try {
    if (!cr || !cr.username || !cr.password) throw new Fail("login", "חסרים פרטי משו״ב.");
    let s                = null; let kids = st.kids;
    if (st.cookies && kids?.length && st.year === year) {
      s = new Client(st.cookies, st.csrf, transport);
      if ((await s.req("GET", `students/${kids[0].guid}/timetable`, undefined, 30000)).status !== 200) s = null;
    }
    let devicePass = st.devicePass;
    if (!s) {
      const sent = !!devicePass, l = await login(cr, year, dev, transport, devicePass);
      s = l.s; kids = l.kids; devicePass = l.devicePass; res.relogin = true;
      if (l.changed) res.passwordChanged = true;        // the caller keeps newPassword as the password from now on
      res.device = { sent, got: l.gotDevicePass };   // whether Mashov's device key went out and came back (no values), to see why "new device" mails still come
    }
    const S = s; const K = kids || [];
    // core = timetable, homework, holidays: a server error there keeps yesterday's data instead of publishing an empty day.
    const get = async (p        , d      = null, core = false) => {
      const r = await S.req("GET", p);
      if (r.status === 401) throw new Fail("error", "החיבור פג באמצע הסנכרון.");
      if (core && r.status >= 500) throw new Fail("error", `משו״ב החזיר שגיאה (${r.status}).`);
      if (r.status !== 200) return d;                        // 403 = feature off at this school
      try { return await r.json(); } catch { if (core) throw new Fail("error", "משו״ב החזיר תשובה לא תקינה."); return d; }
    };

    const holidays = ((await get("holidays", [], true)) || []).map((h     ) => ({ name: String(h.hollyDayName || "").trim(), start: day(h.startDate), end: day(h.endDate) }))
      .sort((a     , b     ) => String(a.start).localeCompare(String(b.start)));
    let bells = ((await get("bells", [])) || []).map((b     ) => ({ n: b.lessonNumber || b.lesson, start: String(b.startTime || "").slice(0, 5), end: String(b.endTime || "").slice(0, 5) }));
    if (!bells.length || !bells.every((b     ) => b.n && b.start)) bells = old.bells || [];
    const isHol = (iso        ) => holidays.some((h     ) => h.start <= iso && iso <= (h.end || h.start));
    const lo = addDays(today, -PAST), hi = addDays(today, AHEAD);

    const oldkey = new Map                ();       // keep old keys for unchanged items so "done" ticks survive
    const ok = (...a           ) => JSON.stringify(a);
    for (const k of old.kids || []) for (const x of k.dated || []) oldkey.set(ok(k.id, x.kind, x.subject ?? null, x.text ?? null, x.given || x.date), x.key);

    const outKids        = []; const used = new Set        ();
    for (const [i, k] of K.entries()) {
      const kid = kidId?.(k.name, i) || `kid${i + 1}`;
      const G = `students/${k.guid}/`;
      const ttRaw        = (await get(G + "timetable", [], true)) || [];
      const subj                         = {};
      for (const t of ttRaw) subj[t.groupDetails.groupId] = String(t.groupDetails.subjectName || "").trim();
      const tt                        = {};
      for (const t of ttRaw) { const x = t.timeTable; (tt[String(x.day)] ||= []).push({ n: x.lesson, g: x.groupId, subject: subj[x.groupId] }); }
      for (const d of Object.values(tt)) d.sort((a, b) => a.n - b.n);
      const gdays = new Map                     ();
      for (const [d, ls] of Object.entries(tt)) for (const l of ls) { if (!gdays.has(l.g)) gdays.set(l.g, new Set()); gdays.get(l.g) .add(Number(d)); }
      const nextLesson = (g        , given        ) => {      // due date = next school day this group meets
        for (let n = 1; n < 22; n++) { const iso = addDays(given, n); const wd = new Date(iso + "T12:00:00Z").getUTCDay() + 1; // Sun=1
          if (gdays.get(g)?.has(wd) && !isHol(iso)) return iso; }
        return given;
      };
      const dated        = [];
      const add = (kind        , date               , subject        , text        , o                                                                            ) => {
        if (!date || !text || !(lo <= date && date <= hi)) return;
        const key = oldkey.get(ok(kid, kind, subject, text, o.given || date)) || `${kid}-${kind !== "event" ? kind[0] : "b"}${h12(...o.raw)}`;
        if (used.has(key)) return; used.add(key);
        const x      = { date, key, kind, subject, text };
        if (o.tone) x.tone = o.tone;
        if (o.given) { x.given = o.given; x.inferred = true; }
        if (o.lesson !== undefined && o.lesson !== null) x.lesson = o.lesson;
        dated.push(x);
      };
      for (const h of (await get(G + "homework", [], true)) || []) {
        const given = day(h.lessonDate); if (!given) continue;
        const txt = String(h.homework || "").split(/\r?\n/).map((p        ) => p.trim()).filter(Boolean).join(" · ");
        add("hw", nextLesson(h.groupId, given), String(h.subjectName || subj[h.groupId] || "").trim(), txt, { given, raw: ["hw", h.groupId, given, h.lesson, txt] });
      }
      for (const b of (await get(G + "behave", [])) || []) {
        const name = String(b.achvaName || "").trim();
        add("event", day(b.lessonDate), String(b.subject || "").trim(), name, { tone: name.startsWith("חיזוק חיובי") ? "pos" : "neg",
          raw: ["b", b.lessonId, b.eventCode, b.timestamp, b.groupId] });
      }
      // Grades: the recent ones also show as news (dated), and the whole year goes into the child's grades sheet.
      const grades                                                                    = [];
      for (const g of (await get(G + "grades", [])) || []) {
        if (g.grade === null || g.grade === undefined) continue;
        const gd = day(g.eventDate);
        if (gd) grades.push({ date: gd, subject: String(g.subjectName || "").trim(), event: String(g.gradingEvent || g.gradeType || "").trim(), grade: String(g.grade).trim().slice(0, 12) });
        add("grade", day(g.eventDate), String(g.subjectName || "").trim(), `${String(g.gradingEvent || g.gradeType || "").trim()} · ${g.grade}`,
          { tone: "info", raw: ["g", g.id, g.gradingEventId, g.groupId] });
      }
      for (const p of (await get(G + "lessons/plans", [])) || []) {
        const txt = String(p.plan || "").split(/\r?\n/).map((l        ) => l.trim()).filter(Boolean).join(" · ");
        add("plan", day(p.lessondate), subj[p.groupid] || "", txt, { lesson: p.lesson, raw: ["p", p.groupid, p.lessondate, p.lesson] });
      }
      // Teachers by subject, for the contact footer (names only). Any shape Mashov sends that lacks them gives none.
      const teachers                                         = [];
      for (const g of (await get(G + "groups", [])) || []) {
        const subject = String(g?.subjectName || g?.groupName || "").trim();
        const names = [...new Set([...(Array.isArray(g?.groupTeachers) ? g.groupTeachers : []), ...(Array.isArray(g?.teachers) ? g.teachers : []), g?.teacherName ? { teacherName: g.teacherName } : null]
          .map((t     ) => String(t?.teacherName || t?.name || "").trim()).filter(Boolean))];
        if (!subject || !names.length) continue;
        const had = teachers.find(t => t.subject === subject);
        if (had) had.names = [...new Set([...had.names, ...names])]; else teachers.push({ subject, names });
      }
      teachers.sort((a, b) => a.subject.localeCompare(b.subject, "he"));
      const kindOrd = (a     , b     ) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0;
      dated.sort(kindOrd);
      grades.sort((a, b) => b.date.localeCompare(a.date));
      outKids.push({ id: kid, name: k.name, cls: k.cls, tt, dated, ...(grades.length ? { grades: grades.slice(0, 300) } : {}), ...(teachers.length ? { teachers } : {}), ...(k.self ? { self: true } : {}), _guid: k.guid });
    }

    // inbox: fetch the body of every new or uncached conversation, so each message opens in OurDay.
    // Opening an unread one marks it read in Mashov; OurDay's own read status (inboxRead) is separate.
    const cache = new Map             (); for (const m of oldbox.messages || []) if (m.cid) cache.set(m.cid, m);
    const msgs        = [];
    for (const c of (await get("mail/inbox/conversations?skip=0&take=30", [])) || []) {
      const cid = c.conversationId, m0 = (c.messages || [{}])[0] || {}, o = cache.get(cid) || {};
      const m      = { cid, key: o.key || "m" + h12(cid), date: day(c.sendTime), subject: String(c.subject || "").trim(), files: !!c.hasAttachments,
        from: String(m0.senderName || "").replace(/^[^/]*\//, "").trim(), unread: !!c.isNew };
      let body                = c.isNew ? null : (o.body ?? null);   // new = unread or a new reply: read it again
      if (body === null) {
        const full = (await get("mail/conversations/" + cid, {})) || {};
        body = (full.messages || []).filter((x     ) => x.body).map((x     ) => textOf(x.body)).join("\n\n") || o.body || null;
      }
      if (body) m.body = body.slice(0, 3000);
      msgs.push(m);
    }
    const board        = []; const seen = new Set        ();
    for (const k of outKids) for (const e of (await get(`students/${k._guid}/messageBoard`, [])) || []) {
      const t = textOf(e.eventtext);
      if (!t || seen.has(t) || (day(e.expirationDate || "9999") || "9999") < today) continue;
      seen.add(t); const link = /href="([^"]+)"/.exec(e.eventtext || "");
      const b      = { board: true, date: null, from: "לוח מודעות", key: "n" + h12(t), subject: t, unread: false };
      const href = link ? unescapeHtml(link[1]).trim() : "";
      if (/^https?:\/\//i.test(href)) b.link = href;          // never javascript: or data: links from the board
      board.push(b);
    }
    for (const k of outKids) delete k._guid;

    const stamp = nowStamp();
    const snap = { v: 2, source: "mashov", status: "ok", note: "", semel: Number(cr.semel), updatedAt: stamp, bells, holidays, kids: outKids };
    Object.assign(res, { ok: true, kids: Object.fromEntries(outKids.map(k => [k.id, k.dated.length])), messages: msgs.length, board: board.length });
    return { snap, inbox: { updatedAt: stamp, messages: [...msgs, ...board] },
      session: { cookies: S.cookies, csrf: S.csrf, deviceUuid: dev, ...(devicePass ? { devicePass } : {}), year, kids: K, savedAt: stamp }, result: res };
  } catch (e) {
    if (e instanceof Fail) {
      const snap = Object.keys(old).length ? { ...old } : { v: 2, kids: [], bells: [], holidays: [] };
      Object.assign(snap, { status: e.status, note: e.note, source: "mashov", updatedAt: (snap       ).updatedAt || nowStamp() });
      Object.assign(res, { ok: false, status: e.status, note: e.note });
      return { snap, result: res };
    }
    Object.assign(res, { ok: false, status: "network", note: String((e         )?.message || e).slice(0, 200) }); // transient: snap untouched
    return { result: res };
  }
}
