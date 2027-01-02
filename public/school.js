// Pure school-day helpers shared by the page (window.OurDaySchool) and the tests. No DOM, no storage.
(function (root) {
  const D = iso => new Date(iso + "T12:00:00Z");
  const add = (iso, n) => { const d = D(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const diff = (a, b) => Math.round((D(b) - D(a)) / 864e5);
  const wd = iso => D(iso).getUTCDay();
  const DEFAULT_ANCHOR = "2026-11-27";   // a Friday whose weekend (Fri–Sat) is with Dad

  // Custody: Mon+Wed Dad, Sun+Tue Mom; Thursday and Fri–Sat alternate in opposite directions.
  function custodyOn(iso, anchor) {
    const w = wd(iso);
    if (w === 1 || w === 3) return "dad";
    if (w === 0 || w === 2) return "mom";
    const a = /^\d{4}-\d{2}-\d{2}$/.test(anchor || "") && wd(anchor) === 5 ? anchor : DEFAULT_ANCHOR;
    const fri = w === 4 ? add(iso, 1) : w === 5 ? iso : add(iso, -1);
    const dadWeekend = Math.abs(Math.round(diff(a, fri) / 7)) % 2 === 0;
    return w === 4 ? (dadWeekend ? "mom" : "dad") : (dadWeekend ? "dad" : "mom");
  }

  // ---- family setup and family dates (parents choose them in ⚙; stored encrypted, never in the repo) ----
  // Setup value (≤ 40 chars, one sync mark): "<mode>|<custody>|<anchor>|<label A>|<label B>".
  //   mode: mf mom and dad · ff two moms · mm two dads · f only mom · m only dad · tog two parents, one home
  //   custody: alt (Mon+Wed with A, Sun+Tue with B, Thursday and weekends alternate) or none
  //   anchor: a Friday whose weekend is with A. A and B fill the two home slots the page already has ("dad", "mom").
  const FAMILY_MODES = {
    mf: { t: "אמא ואבא", two: true, a: "אבא", b: "אמא" },
    ff: { t: "שתי אמהות", two: true, a: "אמא", b: "אמא" },
    mm: { t: "שני אבות", two: true, a: "אבא", b: "אבא" },
    f: { t: "רק אמא", one: "mom", b: "אמא" },
    m: { t: "רק אבא", one: "dad", a: "אבא" },
    tog: { t: "שני הורים, בית אחד", a: "אבא", b: "אמא" },
  };
  const cleanLabel = s => String(s ?? "").replace(/[|\n\r]/g, " ").trim().slice(0, 10);
  function parseSetup(value) {
    const [mode, cu, anchor, a, b] = String(value ?? "").split("|");
    const m = FAMILY_MODES[mode]; if (!m) return null;
    const anchorOk = /^\d{4}-\d{2}-\d{2}$/.test(anchor || "") && wd(anchor) === 5;
    return { mode, custody: m.two && cu === "alt" ? "alt" : "none", anchor: anchorOk ? anchor : DEFAULT_ANCHOR,
      a: cleanLabel(a) || m.a || "", b: cleanLabel(b) || m.b || "" };
  }
  const formatSetup = s => [s.mode, s.custody === "alt" ? "alt" : "none", s.anchor || DEFAULT_ANCHOR, cleanLabel(s.a), cleanLabel(s.b)].join("|");
  // What the page shows: which home slots exist, their names, and custody days. Without a saved setup, the
  // data decides (custody from family.json means mom and dad with the fixed pattern).
  function homesOf(setup, snap) {
    const s = setup || (snap?.homes ? parseSetup(snap.homes) : null);
    if (!s) return { mode: null, slots: ["dad", "mom"], labels: { dad: "אבא", mom: "אמא" }, custody: snap?.custody ? { anchor: snap.custody.anchor } : null };
    const m = FAMILY_MODES[s.mode];
    const slots = m.one ? [m.one] : ["dad", "mom"];
    return { mode: s.mode, slots, labels: { dad: s.a || m.a || "אבא", mom: s.b || m.b || "אמא" }, custody: m.two && s.custody === "alt" ? { anchor: s.anchor } : null };
  }
  // The Friday to use as anchor so that the coming weekend is with `slot` (today Fri/Sat: this weekend).
  function anchorFor(today, slot) {
    const w = wd(today), fri = w === 5 ? today : w === 6 ? add(today, -1) : add(today, 5 - w);
    return slot === "dad" ? fri : add(fri, 7);
  }
  // Family dates: "d<id>" marks with value "MM-DD|<kind>|<name>"; kind b birthday, s any other yearly day.
  const validMD = md => /^\d\d-\d\d$/.test(md || "") && new Date("2000-" + md + "T00:00:00Z").toISOString().slice(5, 10) === md;
  function parseDate(value) {
    const s = String(value ?? ""), i = s.indexOf("|", 6);
    const date = s.slice(0, 5), kind = s.slice(6, 7), name = s.slice(8).trim();
    if (!validMD(date) || s[5] !== "|" || i !== 7 || !["b", "s"].includes(kind) || !name || name.length > 32) return null;
    return { name, date, ...(kind === "s" ? { kind: "s" } : {}) };
  }
  const formatDate = d => `${d.date}|${d.kind === "s" ? "s" : "b"}|${String(d.name).replace(/[\n\r]/g, " ").trim().slice(0, 32)}`;
  const isDateId = id => /^d[a-z0-9]{4,16}$/.test(id);
  // Dates from the family marks ({id: {value}}), sorted by day of the year; none saved yet → the fallback list.
  function familyDates(col, fallback = []) {
    const out = [];
    for (const [id, v] of Object.entries(col || {})) { const d = isDateId(id) && v && parseDate(v.value); if (d) out.push({ id, ...d }); }
    return out.length ? out.sort((x, y) => x.date.localeCompare(y.date) || x.name.localeCompare(y.name)) : (fallback || []);
  }
  const dateTitle = b => b.kind === "s" ? b.name : "יום הולדת ל" + b.name;

  // First d.m or d/m(/y) date in a text, resolved against ref (a date more than 60 days back means next year).
  function findDate(txt, ref) {
    const m = /(?:^|[^\d.])(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?![\d:])/.exec(txt || ""); if (!m || !ref) return null;
    const d = +m[1], mo = +m[2]; if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
    const y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : +ref.slice(0, 4);
    let iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (isNaN(D(iso)) || D(iso).toISOString().slice(0, 10) !== iso) return null;
    if (!m[3] && diff(ref, iso) < -60) iso = `${y + 1}${iso.slice(4)}`;
    return iso;
  }

  // Tests and quizzes coming up, from lesson plans (that lesson's date) and homework or notes that name a date.
  const TEST = /מבחן|בוחן/;
  function upcomingTests(kids, today, days = 21) {
    const out = [], seen = new Set();
    for (const k of kids || []) for (const x of k.dated || []) {
      if (!["plan", "hw", "event"].includes(x.kind) || !TEST.test(x.text || "")) continue;
      const date = findDate(x.text, x.given || x.date) || (x.kind === "plan" ? x.date : null);
      if (!date || date < today || diff(today, date) > days) continue;
      const id = k.id + "|" + date + "|" + (x.subject || "");
      if (seen.has(id)) continue; seen.add(id);
      out.push({ kid: k.id, name: k.name, date, subject: x.subject || "", text: x.text });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.kid.localeCompare(b.kid));
  }

  // School days in a row with every homework task ticked, counting back from today.
  // Today counts once it is all done; an unfinished today doesn't break the streak.
  function streak(dated, done, today, isTodo) {
    const hw = (dated || []).filter(x => x.kind === "hw" && x.date <= today && isTodo(x));
    const days = [...new Set(hw.map(x => x.date))].sort().reverse();
    let n = 0;
    for (const d of days) {
      if (hw.filter(x => x.date === d).every(x => done[x.key])) n++;
      else if (d !== today) break;
    }
    return n;
  }

  // Next yearly date (YYYY-MM-DD) of a MM-DD birthday, from today; 29.2 moves to the next leap year.
  function nextBirthday(md, today) {
    let y = +today.slice(0, 4); if (md < today.slice(5)) y++;
    if (md === "02-29") while (new Date(Date.UTC(y, 1, 29)).getUTCMonth() !== 1) y++;
    return `${y}-${md}`;
  }

  // Upcoming dates in three lists: tests, school holidays, family birthdays. Each sorted by date.
  function upcomingDates({ holidays = [], birthdays = [] }, today, tests = [], many = false) {
    return {
      tests: tests.slice(0, 6).map(t => ({ start: t.date, kid: t.kid, name: `מבחן${t.subject ? " ב" + t.subject : ""}${many ? " · " + t.name : ""}` })),
      holidays: holidays.filter(h => h.start && (h.end || h.start) >= today).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 4)
        .map(h => ({ start: h.start, end: h.end, name: h.name })),
      birthdays: birthdays.map(b => ({ start: nextBirthday(b.date, today), name: dateTitle(b), ...(b.kind === "s" ? { kind: "s" } : {}) }))
        .sort((a, b) => a.start.localeCompare(b.start)),
    };
  }

  // iCalendar file: all-day events for school holidays, tests, and yearly birthdays.
  const esc = s => String(s).replace(/[\\;,]/g, c => "\\" + c).replace(/\r?\n/g, "\\n");
  const compact = iso => iso.replace(/-/g, "");
  function fold(line) {                          // 75-octet lines, never splitting a character
    const te = new TextEncoder(), out = []; let cur = "", n = 0;
    for (const ch of line) {
      const b = te.encode(ch).length;
      if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; n = 0; }
      cur += ch; n += b;
    }
    return out.concat(cur).join("\r\n ");
  }
  // Upcoming dates as calendar events: school holidays, tests, and yearly birthdays. One list feeds both the
  // Google Calendar links and the .ics file, so an event keeps the same id wherever it goes. end is exclusive.
  const tag = s => encodeURIComponent(s).replace(/%/g, "");
  function calendarEvents({ holidays = [], birthdays = [], tests = [] }, today) {
    const out = [];
    for (const h of holidays) if (h.start && (h.end || h.start) >= today)
      out.push({ id: `hol-${compact(h.start)}`, kind: "hol", title: h.name, start: h.start, end: add(h.end || h.start, 1) });
    for (const b of birthdays) {
      const start = nextBirthday(b.date, today);
      out.push({ id: `bday-${b.date}-${tag(b.name)}`, kind: "bday", title: dateTitle(b), start, end: add(start, 1), yearly: true });
    }
    for (const t of tests)
      out.push({ id: `test-${t.kid}-${compact(t.date)}-${tag(t.subject).slice(0, 40)}`, kind: "test", title: `מבחן${t.subject ? " ב" + t.subject : ""} · ${t.name}`,
        start: t.date, end: add(t.date, 1), details: t.text || "" });
    return out.sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  }

  // Google Calendar's own add-event screen, filled in. Nothing is saved until the parent presses Save there.
  function googleCalendarUrl(e) {
    const q = new URLSearchParams({ action: "TEMPLATE", text: e.title, dates: `${compact(e.start)}/${compact(e.end)}`,
      details: (e.details ? e.details + "\n\n" : "") + "נוסף מ-OurDay" });
    if (e.yearly) q.set("recur", "RRULE:FREQ=YEARLY");
    return "https://calendar.google.com/calendar/render?" + q;
  }

  function toIcs(data, today, stamp) {
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//OurDay//HE", "CALSCALE:GREGORIAN", "X-WR-CALNAME:OurDay"];
    for (const e of calendarEvents(data, today))
      lines.push("BEGIN:VEVENT", `UID:${e.id}@ourday`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${compact(e.start)}`, `DTEND;VALUE=DATE:${compact(e.end)}`,
        `SUMMARY:${esc(e.title)}`, "TRANSP:TRANSPARENT", ...(e.yearly ? ["RRULE:FREQ=YEARLY"] : []), ...(e.details ? [`DESCRIPTION:${esc(e.details)}`] : []), "END:VEVENT");
    lines.push("END:VCALENDAR");
    return lines.map(fold).join("\r\n") + "\r\n";
  }

  // Equipment the teachers wrote in lesson plans ("ציוד: ...") plus sports clothes on PE days.
  function packFor(lessons, plans) {
    const out = [];
    const put = t => { t = t.replace(/^[\s.,:;·\-–]+|[\s.,:;·\-–]+$/g, ""); if (t.length > 1 && t.length < 40 && !out.includes(t)) out.push(t); };
    plans.forEach(p => { const m = /ציוד\s*:\s*([^·\n]+)/.exec(p.text); if (m) m[1].split(/[,+]|\s+ו(?=[א-ת])/).forEach(put); });
    if (lessons.some(l => /גופני|ספורט/.test(l.subject))) put("בגדי ספורט ונעליים");
    return out.slice(0, 10);
  }

  // Homework kind: "todo", "ifnot" (only if not finished in class) or "info" (a lesson recap, no checkbox).
  const HW_DO = /להשלים|לסיים|להכין|לפתור|לקרוא|ללמוד|לחזור|להביא|לכתוב|לתרגל|לצייר|לענות|לשנן|להתכונן|למלא|יש ל|עליו ל|מי ש|עד עמ|שאלות|למבחן|לבוחן|משימ/;
  const HW_RECAP = /^(עבדנו|למדנו|עברנו|המשך|קראנו|דיברנו|שוחחנו|צפינו|סיכמנו|התחלנו|אין)/;
  function hwType(text) {
    const t = (text || "").trim();
    return HW_DO.test(t) ? (/מי שלא|מי שטרם/.test(t) ? "ifnot" : "todo") : HW_RECAP.test(t) ? "info" : "todo";
  }

  // Family settings (family.json in the repo; the same shape can come from a phone later). Nothing here is needed:
  // without it kids are "kid1", "kid2"… in Mashov's order, with no custody days and no pickup line.
  //   kids:    [{ id, match (names, "a|b"), gender ("m"/"f"), look: { icon, color, world } }]
  //   custody: { anchor } a Friday whose weekend is with Dad (the only pattern so far: Mon+Wed Dad, Sun+Tue Mom, Thu and weekend alternate)
  //   pickup:  { by, of } the child who walks to collect the other one when finishing first
  const ID = /^[a-z][a-z0-9]{0,15}$/, RESERVED = ["dad", "mom", "parents", "both", "kid"];
  function familyOf(cfg) {
    const kids = (Array.isArray(cfg?.kids) ? cfg.kids : []).filter(k => k && ID.test(k.id) && !RESERVED.includes(k.id))
      .map(k => ({ id: k.id, match: typeof k.match === "string" ? k.match : "", gender: k.gender === "f" ? "f" : k.gender === "m" ? "m" : "", look: k.look && typeof k.look === "object" ? k.look : {} }));
    const a = cfg?.custody?.anchor, anchorOk = typeof a === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a) && wd(a) === 5;
    const ids = kids.map(k => k.id), p = cfg?.pickup;
    return { kids, custody: cfg?.custody ? { anchor: anchorOk ? a : DEFAULT_ANCHOR } : null,
      pickup: p && ids.includes(p.by) && ids.includes(p.of) && p.by !== p.of ? { by: p.by, of: p.of } : null };
  }
  // The id for the i-th child in Mashov's list: the first family entry whose names match, else "kid<i+1>".
  function kidId(name, i, fam) {
    for (const k of fam?.kids || []) { if (!k.match) continue; try { if (new RegExp(k.match, "i").test(name || "")) return k.id; } catch {} }
    return "kid" + (i + 1);
  }

  // What's new since this device last looked: grades, behaviour notes and homework (not lesson recaps) whose key it
  // hasn't seen. Keys survive syncs for unchanged items, so only really new ones show. `known` null = first visit: nothing.
  const FRESH = { grade: 0, event: 1, hw: 2 };
  const freshable = x => x && x.key && x.kind in FRESH && !(x.kind === "hw" && hwType(x.text) === "info");
  function freshKeys(kids) { return (kids || []).flatMap(k => (k.dated || []).filter(freshable).map(x => x.key)); }
  function whatsNew(kids, known) {
    if (!known) return [];
    const seen = known instanceof Set ? known : new Set(known);
    const out = [];
    for (const k of kids || []) for (const x of k.dated || []) if (freshable(x) && !seen.has(x.key)) out.push({ ...x, kid: k.id, name: (k.name || "").split(" ")[0] });
    return out.sort((a, b) => FRESH[a.kind] - FRESH[b.kind] || ((b.date || "") < (a.date || "") ? -1 : (b.date || "") > (a.date || "") ? 1 : 0));
  }

  // Evening note for the next school day: who has them, end times, homework, what to pack, tests soon.
  // Kept short on purpose: it leaves the encrypted bundle. Returns null when there is nothing to say.
  const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  const dm = iso => `${+iso.slice(8)}.${+iso.slice(5, 7)}`;
  function buildDigest(snap, today) {
    if (!snap || !snap.kids || !snap.kids.length) return null;
    let day = add(today, 1); if (wd(day) === 6) day = add(day, 1);
    const rel = day === add(today, 1) ? "מחר" : "ביום ראשון", head = `OurDay · ${rel}, ${dm(day)}`;
    const hol = (snap.holidays || []).find(h => h.start <= day && day <= (h.end || h.start));
    if (hol) return `${head}\n${hol.name}: אין לימודים`;
    const lessonsOf = k => (k.tt?.[String(wd(day) + 1)] || []).slice().sort((a, b) => a.n - b.n);
    const bell = n => (snap.bells || []).find(b => b.n === n) || {};
    const kids = snap.kids.filter(k => lessonsOf(k).length);
    if (!kids.length) return null;
    const lines = [head, ...((h => h.custody ? [`אצל ${h.labels[custodyOn(day, h.custody.anchor)]}`] : [])(homesOf(null, snap)))];
    for (const k of kids) {
      const items = (k.dated || []).filter(x => x.date === day), ls = lessonsOf(k);
      const hw = items.filter(x => x.kind === "hw" && hwType(x.text) !== "info").length;
      const pack = packFor(ls, items.filter(x => x.kind === "plan"));
      const end = ((k.bells?.length ? k.bells : snap.bells || []).find(b => b.n === ls.at(-1).n) || {}).end;
      lines.push(`${k.name.split(" ")[0]}: ${end ? "עד " + end : ls.length + " שיעורים"}${hw ? ` · שיעורי בית ${hw}` : ""}${pack.length ? ` · לתיק: ${pack.join(", ")}` : ""}`);
    }
    for (const t of upcomingTests(kids, day, 3)) lines.push(`מבחן${t.subject ? " ב" + t.subject : ""} (${t.name.split(" ")[0]}) ${t.date === day ? rel : "ב־" + dm(t.date)}`);
    const bd = (snap.birthdays || []).filter(b => b.date === day.slice(5));
    if (bd.some(b => b.kind !== "s")) lines.push(`יום הולדת ל${bd.filter(b => b.kind !== "s").map(b => b.name).join(" ול")} 🎂`);
    for (const b of bd.filter(b => b.kind === "s")) lines.push(`${b.name} ⭐`);
    return lines.join("\n");
  }

  // Behaviour notes of the last `days` days per child, grouped by what Mashov calls them (no fixed list): the
  // ones to talk about first, then the praise; most frequent first. Each group has its count, last date and subjects.
  function behaviorSummary(kids, today, days = 14) {
    const from = add(today, -days);
    return (kids || []).map(k => {
      const m = new Map();
      for (const x of k.dated || []) {
        if (x.kind !== "event" || !x.text || !(x.date > from && x.date <= today)) continue;
        const pos = x.tone === "pos", id = (pos ? "p|" : "n|") + x.text;
        const e = m.get(id) || { text: x.text, pos, n: 0, last: x.date, subjects: [] };
        e.n++; if (x.date > e.last) e.last = x.date;
        if (x.subject && !e.subjects.includes(x.subject)) e.subjects.push(x.subject);
        m.set(id, e);
      }
      const items = [...m.values()].sort((a, b) => a.pos - b.pos || b.n - a.n || (a.last < b.last ? 1 : -1));
      return { id: k.id, name: k.name, items };
    }).filter(k => k.items.length);
  }

  // Phone version with more than one Mashov login (children in different schools, one login per school): each login
  // gets its own child ids (kid1… for the first, kidb1… for the second, and so on), and the logins are merged into one
  // day. Each child keeps its own school's bell times; holidays are joined; the oldest update time is shown, and a
  // login that failed shows its note. The same child reached by two logins (same name and class) shows once. Pure.
  const accountKidId = (a, i) => a === 0 ? `kid${i + 1}` : `kid${String.fromCharCode(97 + Math.min(a, 25))}${i + 1}`;
  function mergeAccounts(list) {
    const ok = (list || []).filter(x => x && x.snap && Array.isArray(x.snap.kids));
    if (!ok.length) return null;
    const kids = [], hol = new Map(), schools = [], seen = new Set();
    for (const { snap } of ok) {
      for (const k of snap.kids) { const twin = `${k.name}|${k.cls || ""}`; if (seen.has(k.id) || (k.name && seen.has(twin))) continue; seen.add(k.id); if (k.name) seen.add(twin); kids.push({ ...k, ...(snap.bells?.length && !k.bells ? { bells: snap.bells } : {}), ...(snap.semel ? { semel: snap.semel } : {}) }); }
      for (const h of snap.holidays || []) hol.set(h.name + "|" + h.start, h);
      if (snap.semel) schools.push({ semel: snap.semel, kids: snap.kids.map(k => k.id).filter(id => kids.some(x => x.id === id)), status: snap.status || "ok" });
    }
    const snaps = ok.map(x => x.snap), bad = snaps.find(x => x.status && x.status !== "ok");
    const times = snaps.map(x => x.updatedAt).filter(Boolean).sort();
    const snap = { ...snaps[0], kids, holidays: [...hol.values()].sort((a, b) => String(a.start).localeCompare(String(b.start))), schools,
      updatedAt: times[0] || snaps[0].updatedAt, status: bad ? bad.status : snaps[0].status, note: bad ? bad.note : snaps[0].note };
    const messages = ok.flatMap(x => (x.inbox && x.inbox.messages) || []);
    return { snap, inbox: { updatedAt: snap.updatedAt, messages } };
  }

  // School picker for the phone sign-in: list is [[semel, name], ...] (public/schools.json). Every word of the query
  // must appear in the name (quotes dropped, so חטב finds חט"ב; dashes and brackets ignored); digits alone match the start of the school code.
  const normSchool = t => String(t ?? "").toLowerCase().replace(/["'״׳`]/g, "").replace(/[\-–—()+.,/\\]/g, " ").replace(/\s+/g, " ").trim();
  function schoolSearch(list, q, limit = 8) {
    const query = normSchool(q);
    if (!query || !Array.isArray(list)) return [];
    if (/^\d+$/.test(query)) return list.filter(s => String(s[0]).startsWith(query)).slice(0, limit);
    const words = query.split(" "), hits = [];
    for (const s of list) {
      const n = normSchool(s[1]);
      if (!words.every(w => n.includes(w))) continue;
      const at = n.indexOf(words[0]);
      hits.push([at === 0 ? 0 : n[at - 1] === " " ? 1 : 2, at, s]);
    }
    return hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, limit).map(h => h[2]);
  }

  root.OurDaySchool = { custodyOn, findDate, upcomingTests, upcomingDates, streak, toIcs, calendarEvents, googleCalendarUrl, packFor, hwType, buildDigest, whatsNew, freshKeys, familyOf, kidId, schoolSearch, behaviorSummary, mergeAccounts, accountKidId, DEFAULT_ANCHOR,
    FAMILY_MODES, parseSetup, formatSetup, homesOf, anchorFor, parseDate, formatDate, isDateId, familyDates, dateTitle };
})(typeof window !== "undefined" ? window : globalThis);
