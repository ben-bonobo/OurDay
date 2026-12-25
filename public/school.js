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
  function toIcs({ holidays = [], birthdays = [], tests = [] }, today, stamp) {
    const ev = (uid, start, end, title, extra = []) => ["BEGIN:VEVENT", `UID:${uid}@ourday`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(start)}`, `DTEND;VALUE=DATE:${compact(end)}`, `SUMMARY:${esc(title)}`, "TRANSP:TRANSPARENT", ...extra, "END:VEVENT"];
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//OurDay//HE", "CALSCALE:GREGORIAN", "X-WR-CALNAME:OurDay"];
    for (const h of holidays) if (h.start && (h.end || h.start) >= today)
      lines.push(...ev(`hol-${compact(h.start)}`, h.start, add(h.end || h.start, 1), h.name));
    for (const b of birthdays) {
      let y = +today.slice(0, 4); if (b.date < today.slice(5)) y++;
      if (b.date === "02-29") while (new Date(Date.UTC(y, 1, 29)).getUTCMonth() !== 1) y++;
      const start = `${y}-${b.date}`;
      lines.push(...ev(`bday-${b.date}-${encodeURIComponent(b.name).replace(/%/g, "")}`, start, add(start, 1), "יום הולדת ל" + b.name, ["RRULE:FREQ=YEARLY"]));
    }
    for (const t of tests)
      lines.push(...ev(`test-${t.kid}-${compact(t.date)}-${encodeURIComponent(t.subject).replace(/%/g, "").slice(0, 40)}`, t.date, add(t.date, 1),
        `מבחן${t.subject ? " ב" + t.subject : ""} · ${t.name}`, t.text ? [`DESCRIPTION:${esc(t.text)}`] : []));
    lines.push("END:VCALENDAR");
    return lines.map(fold).join("\r\n") + "\r\n";
  }

  root.OurDaySchool = { custodyOn, findDate, upcomingTests, streak, toIcs, DEFAULT_ANCHOR };
})(typeof window !== "undefined" ? window : globalThis);
