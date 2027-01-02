// OurDay on GitHub Pages: stands in for the Claude page APIs (db, user, mcp, sample, permissions).
// The nightly job publishes data/ourday.enc, encrypted with the dashboard password; it is decrypted
// here in the browser. Homework ticks, inbox read status, dates added to Google Calendar and personal looks sync through the ticks Worker (tasks.js); other preferences remain local.
(() => {
  const KID_ROUTE = /^[a-z][a-z0-9]{0,15}$/, DATA = "data/ourday.enc", KEYC = "ourday.key", LOCAL = "ourday.local", KIDC = "ourday.kid";
  // Scrub invitation fragments before any asynchronous work. A child never
  // needs a family key. Old family QR codes must be replaced by a new invite.
  const [route, ...params] = location.hash.slice(1).split("&");
  // A child's link is "#<id>&i=<secret>": any child id from the data (the page can't know them before it decrypts).
  const kidView = KID_ROUTE.test(route) && !["dad", "mom", "parents", "both", "kid"].includes(route) ? route : null;
  let invite = new URLSearchParams(params.join("&")).get("i");
  // Phone version (?app): the parent signs in with Mashov on this device; the data and the login stay here.
  const APP = !kidView && new URLSearchParams(location.search).has("app");
  if (kidView && params.length) history.replaceState(null, "", location.pathname + "#" + kidView);
  window.addEventListener("hashchange", () => location.reload());
  const keySlot = kidView ? KEYC + "." + kidView : KEYC;
  const localSlot = kidView ? LOCAL + "." + kidView : APP ? LOCAL + ".app" : LOCAL;
  if (kidView && localStorage.getItem(KIDC)) localStorage.removeItem(KEYC);
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const tob64 = u => { const a = new Uint8Array(u); let s = ""; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };

  let bundle = { docs: {}, collections: {}, meta: {} }, boxRaw = "", aesKey = null;
  const local = (() => { try { return JSON.parse(localStorage.getItem(localSlot)) || {}; } catch { return {}; } })();
  local.docs ||= {}; local.cols ||= {};
  const saveLocal = () => { try { localStorage.setItem(localSlot, JSON.stringify(local)); } catch {} };

  async function derive(pw, box) {
    const base = await crypto.subtle.importKey("raw", te.encode(pw), "PBKDF2", false, ["deriveKey"]);
    const k = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: b64(box.salt), iterations: box.iter },
      base, { name: "AES-GCM", length: 256 }, true, ["decrypt"]);
    return k;
  }
  async function decrypt(box, key) {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(box.iv) }, key, b64(box.ct));
    return JSON.parse(td.decode(pt));
  }
  async function cachedKey(box) {
    try { const c = JSON.parse(localStorage.getItem(keySlot)); if (c && c.salt === box.salt)
      return await crypto.subtle.importKey("raw", b64(c.k), { name: "AES-GCM" }, false, ["decrypt"]); } catch {}
    return null;
  }
  async function fetchBox() {
    const r = await fetch(DATA + "?t=" + Date.now(), { cache: "no-store" });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error("http " + r.status);
    const raw = await r.text(); return { raw, box: JSON.parse(raw) };
  }

  // ---- phone version: sign in with Mashov here, sync through the relay, keep everything on this device ----
  // The saved state (Mashov session, data and login) is sealed with a key that never leaves this browser
  // (IndexedDB, not extractable), so the stored text alone opens nothing.
  const APPC = "ourday.app";
  let app = null, appBusy = null, relay = null;
  // IndexedDB "ourday-app": store "k" holds the key ("k") and the sealed state ("state", binary, no size limit that
  // matters here; localStorage tops out around 5 MB and a busy inbox went past what it could hold).
  function idb() {
    return new Promise((res, rej) => {
      const rq = indexedDB.open("ourday-app", 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore("k");
      rq.onerror = () => rej(rq.error); rq.onsuccess = () => res(rq.result);
    });
  }
  const idbDo = (mode, fn) => idb().then(db => new Promise((res, rej) => {
    const t = db.transaction("k", mode), r = fn(t.objectStore("k"));
    t.oncomplete = () => res(r?.result); t.onerror = t.onabort = () => rej(t.error);
  }));
  async function idbKey() {
    const k = await idbDo("readonly", st => st.get("k"));
    if (k) return k;
    const nk = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await idbDo("readwrite", st => st.put(nk, "k"));
    return nk;
  }
  async function appSave() {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await idbKey(), te.encode(JSON.stringify(app)));
    await idbDo("readwrite", st => st.put({ iv, ct }, "state"));
    localStorage.removeItem(APPC);      // older versions kept it here
  }
  async function appLoad() {
    try {
      let b = await idbDo("readonly", st => st.get("state"));
      if (!b) { const old = JSON.parse(localStorage.getItem(APPC) || "null"); if (old) b = { iv: b64(old.iv), ct: b64(old.ct) }; }
      if (!b) return null;
      return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.iv }, await idbKey(), b.ct)));
    } catch { return null; }
  }
  // app = { accounts: [{ creds, snap, inbox, session }], at }: one Mashov login per school; a child in another school
  // is a second login. The page sees them merged (OurDaySchool.mergeAccounts).
  const accountsOf = a => a?.accounts || (a?.snap ? [{ creds: a.creds, snap: a.snap, inbox: a.inbox, session: a.session }] : []);
  const merged = () => window.OurDaySchool.mergeAccounts(accountsOf(app)) || { snap: null, inbox: { messages: [] } };
  const appBundle = () => { const m = merged(); return { docs: { "snap/current": { ...m.snap, app: true }, "inbox/current": m.inbox }, collections: {}, meta: { configured: true, app: true } }; };
  async function relayUrl() {
    if (relay) return relay;
    try { const j = await (await fetch("app.json", { cache: "no-store" })).json(); if (/^https?:\/\/[^\s]+$/.test(j.relay || "")) relay = j.relay; } catch {}
    return relay;
  }
  // Sync every login in turn (or, with `add`, sign in one more school). A failed first sign-in keeps nothing.
  async function appSync(add) {
    if (appBusy) return appBusy;
    appBusy = (async () => {
      const url = await relayUrl(); if (!url) return { ok: false, note: "הגרסה לטלפון עוד לא פתוחה." };
      const m = await import("./mashov.js"), S = window.OurDaySchool, accts = accountsOf(app).map(a => ({ ...a }));
      const one = (a, i) => m.runSync({ creds: a.creds, snap: a.snap ?? null, inbox: a.inbox ?? null, session: a.session ?? {},
        kidId: (_name, n) => S.accountKidId(i, n), transport: m.relayTransport(url) });
      // After a temporary password: the new one replaces it once Mashov took it; a pending new one is never kept.
      const settle = (creds, out) => { const { newPassword, ...c } = creds; return out.result.passwordChanged && newPassword ? { ...c, password: newPassword } : c; };
      let result = { ok: true };
      if (add) {
        if (accts.some(a => a.creds.semel === add.semel && a.creds.username.toLowerCase() === add.username.toLowerCase())) return { ok: false, note: "בית הספר הזה כבר מחובר." };
        const out = await one({ creds: add }, accts.length);
        if (!out.result.ok) return out.result;                     // a failed sign-in keeps nothing of it
        accts.push({ creds: settle(add, out), snap: out.snap, inbox: out.inbox, session: out.session }); result = out.result;
      } else {
        for (const [i, a] of accts.entries()) {
          const out = await one(a, i);
          Object.assign(a, { creds: settle(a.creds, out), snap: out.snap ?? a.snap, inbox: out.inbox ?? a.inbox, session: out.session ?? a.session });
          if (!out.result.ok && result.ok) result = { ...out.result, i };
        }
      }
      app = { ...(app || {}), accounts: accts, at: Date.now() };   // keeps the family settings (app.family)
      try { await appSave(); } catch { result.note ||= "לא הצלחנו לשמור במכשיר, אז בפעם הבאה תצטרכו להיכנס שוב."; }
      if (aesKey) { bundle = appBundle(); emitAll(); }
      return result;
    })().catch(e => ({ ok: false, note: "אין אינטרנט כרגע. ננסה שוב כשיחזור." })).finally(() => { appBusy = null; });
    return appBusy;
  }
  let schools = null;   // [[semel, name], ...] from schools.json, loaded once for the picker
  const loadSchools = () => schools || (schools = fetch("schools.json").then(r => r.ok ? r.json() : []).catch(() => []));
  function askLogin(error, last = {}, more = false) {
    return new Promise(res => {
      const esc = t => String(t ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
      const d = gate(`<p>${more ? "מוסיפים בית ספר: נכנסים עם הפרטים של משו״ב של בית הספר השני." : "היי! נכנסים פעם אחת עם הפרטים של משו״ב. הם נשארים רק בטלפון הזה."}</p>
        <div class="g-sch"><input name="school" autocomplete="off" enterkeyhint="search" placeholder="בית ספר: שם, עיר או סמל" aria-label="בית ספר" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="gSchList" required>
        <input type="hidden" name="semel" value="${Number(last.semel) || ""}"><div id="gSchList" class="g-list" role="listbox" hidden></div></div>
        <input name="user" autocomplete="username" placeholder="שם משתמש" aria-label="שם משתמש" required dir="ltr" value="${esc(last.username)}">
        <input name="pass" type="password" autocomplete="current-password" placeholder="סיסמה" aria-label="סיסמה" required>
        <p class="g-e" role="alert"${error ? "" : " hidden"}>${esc(error)}</p><button>כניסה</button>
        <p class="g-s">מקלידים שם של בית ספר, עיר או סמל, ובוחרים מהרשימה.</p>${more ? `<button type="button" class="g-l" data-cancel>ביטול</button>` : `<button type="button" class="g-l" data-forgot>שכחתם את הסיסמה?</button><button type="button" class="g-l" data-priv>מה קורה עם הפרטים שלי?</button>`}`);
      const f = d.querySelector("form"), box = f.elements.school, code = f.elements.semel, list = f.querySelector("#gSchList"), err = f.querySelector(".g-e");
      let shown = [];
      const pick = s => { box.value = s[1]; code.value = s[0]; close(); err.hidden = true; (f.elements.user.value ? f.elements.pass : f.elements.user).focus(); };
      const close = () => { list.hidden = true; box.setAttribute("aria-expanded", "false"); };
      const draw = async () => {
        code.value = "";
        const all = await loadSchools(), q = box.value;
        shown = (window.OurDaySchool?.schoolSearch || (() => []))(all, q, 6);
        list.innerHTML = shown.map((s, i) => `<button type="button" role="option" data-i="${i}"><b>${esc(s[1])}</b><small>${s[0]}</small></button>`).join("")
          || (q.trim().length > 1 ? `<p class="g-none">לא מצאנו. אולי שם קצר יותר, או העיר?</p>` : "");
        list.hidden = !list.innerHTML; box.setAttribute("aria-expanded", String(!list.hidden));
      };
      box.oninput = draw;
      const pv = f.querySelector("[data-priv]"); if (pv) pv.onclick = () => window.odInfo?.("priv");
      const fg = f.querySelector("[data-forgot]"); if (fg) fg.onclick = () => { err.textContent = "במשו״ב עצמו, \"שכחתי סיסמה\" שולח סיסמה זמנית ב-SMS או במייל. נכנסים כאן איתה, בוחרים סיסמה חדשה פעם אחת, והטלפון הזה זוכר אותה."; err.hidden = false; err.classList.add("g-tip");
        if (!f.querySelector(".g-mv")) err.insertAdjacentHTML("afterend", `<a class="g-l g-mv" href="https://web.mashov.info/students/login" target="_blank" rel="noopener noreferrer">לאיפוס הסיסמה במשו״ב</a>`); };
      const cx = f.querySelector("[data-cancel]"); if (cx) cx.onclick = () => { d.remove(); res(null); };
      list.onclick = e => { const b = e.target.closest("button[data-i]"); if (b) pick(shown[+b.dataset.i]); };
      if (code.value) loadSchools().then(all => { const s = all.find(x => x[0] === +code.value); box.value = s ? s[1] : code.value; });
      (last.semel ? (last.username ? f.elements.pass : f.elements.user) : box).focus();
      f.onsubmit = async e => {
        e.preventDefault();
        if (!code.value) {
          const q = box.value.trim(), hits = (window.OurDaySchool?.schoolSearch || (() => []))(await loadSchools(), q, 2);
          if (/^\d{4,8}$/.test(q)) code.value = q;
          else if (hits.length === 1) pick(hits[0]);
          else { err.textContent = "בחרו את בית הספר מהרשימה שנפתחת."; err.hidden = false; box.focus(); if (hits.length) draw(); return; }
        }
        const v = Object.fromEntries(new FormData(f)); d.remove();
        res({ semel: Number(v.semel), username: String(v.user).trim(), password: String(v.pass) });
      };
    });
  }
  // Mashov asks for a new password after a temporary one. Chosen once here; OurDay then keeps it on this device only.
  function askNewPassword(creds, error) {
    return new Promise(res => {
      const esc = t => String(t ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
      const d = gate(`<p>נכנסתם עם סיסמה זמנית, אז משו״ב מבקש לבחור סיסמה חדשה. בוחרים פעם אחת, והטלפון הזה זוכר אותה.</p>
        <input type="text" name="user" autocomplete="username" value="${esc(creds.username)}" hidden>
        <input name="p1" type="password" autocomplete="new-password" placeholder="סיסמה חדשה" aria-label="סיסמה חדשה" required minlength="6">
        <input name="p2" type="password" autocomplete="new-password" placeholder="שוב, לאישור" aria-label="אישור הסיסמה החדשה" required>
        <p class="g-e" role="alert"${error ? "" : " hidden"}>${esc(error)}</p><button>שמירה וכניסה</button>
        <p class="g-s">לפחות 6 תווים, ובלי שם המשתמש בתוכה. כדאי לשמור אותה גם בטלפון, אם הוא מציע.</p><button type="button" class="g-l" data-cancel>ביטול</button>`);
      const f = d.querySelector("form"), err = f.querySelector(".g-e"); f.elements.p1.focus();
      f.querySelector("[data-cancel]").onclick = () => { d.remove(); res(null); };
      f.onsubmit = e => {
        e.preventDefault();
        const a = f.elements.p1.value, b = f.elements.p2.value;
        const bad = a.length < 6 ? "צריך לפחות 6 תווים." : a !== b ? "שתי הסיסמאות לא זהות." : a.toLowerCase().includes(String(creds.username).toLowerCase()) ? "בלי שם המשתמש בתוך הסיסמה." : "";
        if (bad) { err.textContent = bad; err.hidden = false; return; }
        d.remove(); res(a);
      };
    });
  }
  // A background sync that met Mashov's "choose a new password": ask once, then sync again with it.
  async function appSyncUI() {
    const r = await appSync();
    if (r?.status !== "changepass" || r.i === undefined || !accountsOf(app)[r.i]) return r;
    let error = "";
    for (;;) {
      const creds = accountsOf(app)[r.i].creds, pw = await askNewPassword(creds, error); if (!pw) return r;
      creds.newPassword = pw;
      const wait = gate("<p>שומרים את הסיסמה החדשה במשו״ב…</p>");
      const again = await appSync(); wait.remove();
      if (again?.status !== "changepass") return again;
      error = again.note || "משו״ב לא קיבל את הסיסמה. ננסה אחרת?";
    }
  }
  async function appReady() {
    app = await appLoad();
    let error = "", creds = {};
    while (!accountsOf(app).length) {
      creds = await askLogin(error, creds);
      const wait = gate("<p>רגע, מביאים ממשו״ב את היום של הילדים…</p>");
      let r = await appSync(creds); wait.remove();
      while (r?.status === "changepass") {                       // temporary password: choose a new one, then sign in with it
        const pw = await askNewPassword(creds, r.note?.startsWith("משו״ב לא קיבל") ? r.note : ""); if (!pw) break;
        const w2 = gate("<p>שומרים את הסיסמה החדשה במשו״ב…</p>");
        r = await appSync({ ...creds, newPassword: pw }); w2.remove();
      }
      if (!accountsOf(app).length) error = r?.status === "login" ? "משו״ב לא הכיר את הפרטים. שווה לבדוק את בית הספר, שם המשתמש והסיסמה." : r?.status === "changepass" ? "כדי להיכנס צריך לבחור סיסמה חדשה." : r?.note || "לא הצלחנו להתחבר. ננסה שוב?";
    }
    bundle = appBundle(); aesKey = "app"; boxRaw = "app";
    // every open: show the saved day at once, then fetch the fresh one (not right after a sign-in, which just did)
    if (Date.now() - (app.at || 0) > 60e3) setTimeout(() => appSyncUI(), 300);
  }
  async function addSchool() {
    let error = "", creds = {};
    for (;;) {
      creds = await askLogin(error, creds, true); if (!creds) return false;
      const wait = gate("<p>רגע, מביאים את בית הספר הנוסף…</p>");
      let r = await appSync(creds); wait.remove();
      while (r?.status === "changepass") {
        const pw = await askNewPassword(creds, r.note?.startsWith("משו״ב לא קיבל") ? r.note : ""); if (!pw) break;
        const w2 = gate("<p>שומרים את הסיסמה החדשה במשו״ב…</p>");
        r = await appSync({ ...creds, newPassword: pw }); w2.remove();
      }
      if (r?.ok) return true;
      error = r?.status === "login" ? "משו״ב לא הכיר את הפרטים. שווה לבדוק את בית הספר, שם המשתמש והסיסמה." : r?.note || "לא הצלחנו להתחבר. ננסה שוב?";
    }
  }
  window.odApp = APP ? { addSchool, schools: () => accountsOf(app).map(a => a.creds.semel), signOut: async () => {
    // Everything this app keeps on the device: the sealed login and data, settings, ticks, what was seen. Only the
    // separate password-page key (ourday.key*, ourday.kid) stays, since that belongs to the family dashboard, not to ?app.
    app = null; for (const k of Object.keys(localStorage)) if (!/^ourday\.(key|kid)/.test(k)) localStorage.removeItem(k);
    try { await idbDo("readwrite", st => st.clear()); } catch {}
    try { for (const c of await caches.keys()) await caches.delete(c); } catch {}
    location.reload(); } } : null;

  // ---- password gate ----
  const ready = (async () => {
    if (APP) {
      try { return await appReady(); }
      catch { gate(`<p>משהו השתבש בפתיחה. הנתונים שלכם שמורים.</p><button type="button" onclick="location.reload()">לנסות שוב</button>`); return new Promise(() => {}); }
    }
    let wrong = false;
    for (;;) {
      let got;
      try { got = await fetchBox(); } catch { await msg("אין חיבור כרגע. מנסה שוב…", 4000); continue; }
      if (!got) { await msg("עוד אין נתונים. הסנכרון הראשון עדיין לא רץ.", 30000); continue; }
      const { raw, box } = got;
      if (kidView) {
        try {
          const childBox = box.views?.[kidView];
          if (!childBox) throw new Error("Missing child");
          const key = invite ? await derive(invite, childBox) : await cachedKey(childBox);
          if (!key) throw new Error("Missing invitation");
          bundle = await decrypt(childBox, key);
          if (invite) {
            localStorage.setItem(keySlot, JSON.stringify({ salt: childBox.salt, k: tob64(await crypto.subtle.exportKey("raw", key)) }));
            invite = null;
          }
          if (!localStorage.getItem(KEYC)) localStorage.setItem(KIDC, kidView);
          aesKey = key; boxRaw = raw; return;
        } catch {
          gate("<p>צריך קישור אישי חדש מההורים. פתחו את הקישור בדפדפן או סרקו את הקוד החדש.</p>");
          return new Promise(() => {});
        }
      }
      let key = aesKey || await cachedKey(box);
      if (key) { try { bundle = await decrypt(box, key); aesKey = key; boxRaw = raw; return; } catch { localStorage.removeItem(KEYC); aesKey = null; } }
      const pw = await askPassword(wrong);
      try {
        const k = await derive(pw, box); bundle = await decrypt(box, k);
        localStorage.setItem(KEYC, JSON.stringify({ salt: box.salt, k: tob64(await crypto.subtle.exportKey("raw", k)) }));
        aesKey = await cachedKey(box); boxRaw = raw; return;
      } catch { wrong = true; }
    }
  })();
  function gate(html) { const d = document.createElement("div"); d.id = "gate"; d.innerHTML = `<form><div class="g-t"><svg class="gate-logo" aria-hidden="true" viewBox="85 95 1084 1084"><use href="#ourday-star"/></svg>OurDay</div>${html}</form>`; document.body.appendChild(d); return d; }
  function msg(text, ms) { const d = gate(`<p>${text}</p>`); return new Promise(res => setTimeout(() => { d.remove(); res(); }, ms)); }
  function askPassword(wrong) {
    return new Promise(res => {
      const d = gate(`<input type="password" autocomplete="current-password" placeholder="סיסמה" aria-label="סיסמה" required>${wrong ? `<p class="g-e">הסיסמה לא נכונה</p>` : ""}<button>כניסה</button>`);
      const f = d.querySelector("form"), i = d.querySelector("input"); i.focus();
      f.onsubmit = e => { e.preventDefault(); const v = i.value; d.remove(); res(v); };
    });
  }

  // ---- data: the published bundle, with this device's changes on top ----
  const MASHOV = /^data\/users\/[^/]+\/mashov$/;
  function readDoc(p) {
    if (MASHOV.test(p)) return bundle.meta && bundle.meta.configured ? { exists: true, data: { semel: bundle.docs["snap/current"]?.semel ?? null, configured: true } } : { exists: false };
    if (p in local.docs) return { exists: true, data: local.docs[p] };
    if (bundle.docs && p in bundle.docs) return { exists: true, data: bundle.docs[p] };
    return { exists: false };
  }
  function readCol(name) {
    if (APP && name === "family") return { ...(app?.family || {}) };     // phone version: sealed with the rest, on this device only
    const out = { ...((bundle.collections || {})[name] || {}) };
    for (const [id, v] of Object.entries(local.cols[name] || {})) { if (v === null) delete out[id]; else out[id] = v; }
    return out;
  }
  const subs = new Set();
  const snapOf = r => ({ exists: !!r.exists, data: () => r.data });
  function emit(sub) {
    const r = sub.kind === "doc" ? readDoc(sub.path) : readCol(sub.path);
    const j = JSON.stringify(r); if (j === sub.last) return; sub.last = j;
    sub.cb(sub.kind === "doc" ? snapOf(r) : { docs: Object.entries(r).map(([id, v]) => ({ id, data: () => v })) });
  }
  const emitAll = () => subs.forEach(s => { try { emit(s); } catch {} });
  async function refresh() {
    if (APP) return Date.now() - (app?.at || 0) > 5 * 60e3 ? appSyncUI() : undefined;    // on return to the app, at most every 5 minutes
    try { const got = await fetchBox(); if (!got || got.raw === boxRaw) return;
      if (!aesKey) return;
      const k = aesKey;
      try { bundle = await decrypt(kidView ? got.box.views[kidView] : got.box, k); }
      catch { location.reload(); return; }
      boxRaw = got.raw; emitAll(); connectTasks();
    } catch {}
  }
  setInterval(() => { if (!document.hidden) refresh(); }, 10 * 60e3);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.addEventListener("storage", e => { if (e.key === localSlot) { try { Object.assign(local, JSON.parse(e.newValue) || {}); } catch {} emitAll(); } });

  const taskClients = new Map(), taskStatus = new Map();
  function reportTasks(id,state){
    taskStatus.set(id,state);
    const banner=document.getElementById("taskStatus");
    if(!banner) return;
    const values=[...taskStatus.values()];
    banner.textContent=values.includes("pending")?"השינויים נשמרו במכשיר וממתינים לסנכרון":
      values.includes("offline")?"סנכרון המשימות לא זמין כרגע. ננסה שוב אוטומטית.":"";
    banner.hidden=!banner.textContent;
  }
  const CAL="cal:";
  function taskChange(col,key,done,value){
    if(col==="calAdded"){ taskClients.get("inbox")?.client.change(CAL+key,done); return; }
    for(const c of taskClients.values()){
      if(c.col!==col) continue;
      const id=c.map?c.map(key):key;   // look channels keep short ids ("icon"); the page uses "gil.icon"
      if(id!=null && c.valid(id)) c.client.change(id,done,value);
    }
  }
  function connectTasks(){
    // The children are known only now, from the decrypted data: tell the looks catalog before any look channel opens.
    globalThis.OurDayLooks?.configure(bundle.docs?.["snap/current"]?.kids || [], bundle.docs?.["snap/current"]?.family);
    if(typeof startTaskSync!=="function") return;
    for(const {client} of taskClients.values()) client.stop();
    taskClients.clear();taskStatus.clear();
    // Teacher chat (chat.js): parent devices only, never in a kid view.
    const chat=bundle.meta.chat, chatUrl=bundle.meta.chatUrl;
    window.odChat=!kidView && chat?.token && /^https:\/\/[^\s]+$/.test(chatUrl||"") ? {url:chatUrl,token:chat.token} : null;
    try { window.dispatchEvent(new Event("odchat")); } catch {}
    const url=bundle.meta.tasksUrl;                  // the ticks Worker, set by the deploy workflow
    if(!/^https:\/\/[^\s]+$/.test(url||"")) return;   // no service yet: ticks stay on this device
    for(const kid of bundle.docs["snap/current"]?.kids||[]){
      const id=kid.id, access=bundle.meta.tasks?.[id];
      if(!access || (kidView && kidView!==id)) continue;
      const valid=key=>kid.dated?.some(t=>t.kind==="hw"&&t.key===key);
      const client=startTaskSync({url,kid:id,access,storage:localStorage,
        legacy:readCol("done"),valid,status:s=>reportTasks(id,s),
        apply:state=>{
          const col=local.cols.done ||= {};
          for(const [key,v] of Object.entries(state)){
            if(valid(key)) col[key]=v.done?{kid:id,at:new Date(v.time).toISOString()}:null;
          }
          saveLocal(); emitAll();
        }});
      taskClients.set(id,{client,valid,col:"done"});
      client.sync();
    }
    // Inbox read status: parent devices only, through the same Worker, in its own encrypted channel.
    const inbox=bundle.meta.inbox;
    if(inbox && !kidView){
      // The same channel also carries which dates were added to Google Calendar, as "cal:<event id>".
      const isMsg=key=>(bundle.docs["inbox/current"]?.messages||[]).some(m=>m.key===key);
      const valid=key=>key.startsWith(CAL) ? key.length>CAL.length : isMsg(key);
      const client=startTaskSync({url,kid:"inbox",access:inbox,storage:localStorage,
        legacy:readCol("inboxRead"),valid,status:s=>reportTasks("inbox",s),
        apply:state=>{
          const read=local.cols.inboxRead ||= {}, cal=local.cols.calAdded ||= {};
          for(const [key,v] of Object.entries(state)){
            const at=v.done?{at:new Date(v.time).toISOString()}:null;
            if(key.startsWith(CAL)) cal[key.slice(CAL.length)]=at; else if(isMsg(key)) read[key]=at;
          }
          saveLocal(); emitAll();
        }});
      taskClients.set("inbox",{client,valid,col:"inboxRead"});
      client.sync();
    }
    // Family setup and family dates (⚙): parent devices only, in their own encrypted channel.
    const fam=bundle.meta.family;
    if(fam && !kidView){
      const S=globalThis.OurDaySchool, valid=id=>/^(setup|cycle|p[1-4])$/.test(id)||!!S?.isDateId(id);
      const client=startTaskSync({url,kid:"family",access:fam,storage:localStorage,legacy:{},valid,status:s=>reportTasks("family",s),
        apply:state=>{
          const col=local.cols.family ||= {};
          for(const [id,v] of Object.entries(state)) if(valid(id)) col[id]=v.done&&typeof v.value==="string"?{value:v.value}:null;
          saveLocal(); emitAll();
        }});
      taskClients.set("family",{client,valid,col:"family"});
      client.sync();
    }
    // Personal looks: a child's page holds only its own channel; the parent page holds all three.
    const L=globalThis.OurDayLooks;
    for(const [who,access] of Object.entries(bundle.meta.looks||{})){
      if(!L) break;
      const channel=who==="parents"?"look-parents":"look-"+who;
      if(kidView && who!==kidView) continue;
      const valid=id=>L.validId(channel,id);
      const client=startTaskSync({url,kid:channel,access,storage:localStorage,legacy:{},valid,status:s=>reportTasks(channel,s),
        apply:state=>{
          const col=local.cols.looks ||= {};
          for(const [id,v] of Object.entries(state)) if(valid(id)) col[L.toDoc(channel,id)]=v.done&&typeof v.value==="string"?{value:v.value}:null;
          saveLocal(); emitAll();
        }});
      taskClients.set(channel,{client,valid,col:"looks",map:key=>L.fromDoc(channel,key)});
      client.sync();
    }
  }
  ready.then(connectTasks);
  function pullTasks(){
    if(!document.hidden) for(const {client} of taskClients.values()) client.sync();
  }
  setInterval(pullTasks,15000);
  window.addEventListener("online",pullTasks);
  document.addEventListener("visibilitychange",pullTasks);

  const listen = (kind, path, cb) => { const s = { kind, path, cb, last: null }; subs.add(s); setTimeout(() => emit(s), 0); return () => subs.delete(s); };
  const doc = p => ({
    onSnapshot: cb => listen("doc", p, cb),
    get: async () => snapOf(readDoc(p)),
    set: async data => { if (MASHOV.test(p)) return; local.docs[p] = data; saveLocal(); emitAll(); },
  });
  const COLLS = ["done", "inboxRead", "calAdded", "looks", "family"];
  // Phone version: family setup and family dates live in the sealed app state (IndexedDB), never in plain localStorage.
  const appFamily = (id, data) => { if (!app) return; const f = app.family ||= {}; if (data) f[id] = data; else delete f[id];
    appSave().catch(() => {}); emitAll(); };
  const collection = name => ({
    onSnapshot: cb => listen("col", name, cb),
    doc: id => APP && name === "family" ? {
      set: async data => appFamily(id, { value: String(data?.value ?? "").slice(0, 40) }),
      delete: async () => appFamily(id, null),
      get: async () => { const c = readCol(name); return snapOf({ exists: id in c, data: c[id] }); },
    } : COLLS.includes(name) ? {
      set: async data => { (local.cols[name] ||= {})[id] = data; saveLocal(); emitAll(); if(COLLS.includes(name)) taskChange(name,id,true,typeof data?.value==="string"?data.value:undefined); },
      delete: async () => { (local.cols[name] ||= {})[id] = null; saveLocal(); emitAll(); if(COLLS.includes(name)) taskChange(name,id,false); },
      get: async () => { const c = readCol(name); return snapOf({ exists: id in c, data: c[id] }); },
    } : doc(name + "/" + id),
  });
  const db = { doc, collection };

  const user = {
    isOwner: async () => !kidView, can: async () => true, canEdit: async () => !kidView,
    me: async () => kidView ? { id: "kid-" + kidView, name: kidView } : { id: "owner", name: "parent" }, id: async () => "owner",
  };
  const permissions = { state: async () => "granted", request: async () => "granted" };

  // ---- install on a phone: service worker, install button, and (for Ben) the share QR ----
  if ("serviceWorker" in navigator) {
    const sw = navigator.serviceWorker;
    let controlled = !!sw.controller, pending = false, reloading = false;
    function applyUpdate() {
      if (!pending || reloading || document.hidden || !navigator.onLine || !aesKey ||
          document.querySelector("#gate, dialog[open], #odShare, input:focus, textarea:focus")) return;
      reloading = true;
      location.reload();
    }
    sw.addEventListener("controllerchange", () => {
      if (controlled) pending = true;
      controlled = true;
      applyUpdate();
    });
    ready.then(applyUpdate);
    document.addEventListener("close", () => setTimeout(applyUpdate, 0), true);
    document.addEventListener("focusout", () => setTimeout(applyUpdate, 0));
    sw.register("sw.js", { updateViaCache: "none" }).then(reg => {
      const check = () => {
        if (document.hidden || !navigator.onLine) return;
        applyUpdate();
        if (!pending) reg.update().catch(() => {});
      };
      document.addEventListener("visibilitychange", check);
      window.addEventListener("online", check);
      window.addEventListener("pageshow", check);
      setInterval(check, 15 * 60e3);
      check();
    }).catch(() => {});
  }
  let deferred = null;
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferred = e; showInstall(); });
  window.addEventListener("appinstalled", () => { deferred = null; document.getElementById("odInstall")?.remove(); });
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const css = document.createElement("style");
  css.textContent = `#odInstall{position:fixed;inset-inline:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:60;display:flex;gap:10px;align-items:center;padding:12px 14px;border-radius:14px;background:var(--raised,#fff);color:var(--hi,#141418);box-shadow:0 6px 24px rgba(0,0,0,.18);direction:rtl;font:15px Heebo,system-ui,sans-serif}
#odInstall .t{flex:1}#odInstall button{font:inherit;border:0;border-radius:10px;padding:10px 14px;background:#5B45C2;color:#fff;font-weight:600}#odInstall .x{background:transparent;color:var(--mid,#666);padding:10px}
#odShare{border:0;padding:0;border-radius:18px;background:transparent;direction:rtl;font:15px Heebo,system-ui,sans-serif}
#odShare::backdrop{background:rgba(0,0,0,.45)}
#odShare .p{box-sizing:border-box;width:min(420px,92vw);max-height:92vh;overflow:auto;background:var(--bg,#F6F6F8);color:var(--hi,#141418);border-radius:18px;padding:18px;display:grid;gap:14px}
#odShare h2{margin:0;font-size:20px}#odShare .w{margin:0;color:var(--mid,#555);font-size:14px}#odShare .row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#odShare .c{background:#fff;border-radius:14px;padding:6px;display:grid;align-content:start;gap:8px;justify-items:center;color:#141418}#odShare .qr{width:100%}#odShare .c svg{width:100%;height:auto}
#odShare button{font:inherit;border:0;border-radius:10px;padding:10px 12px;background:var(--raised,#e9e9ef);color:inherit}#odShare .c button{width:100%;padding:8px 2px;min-height:44px;background:#eeeafc;color:#42328e}#odShare .close,#odShare .c .send{background:#5B45C2;color:#fff;font-weight:600}`;
  document.head.appendChild(css);
  function showInstall() {
    if (standalone() || document.getElementById("odInstall") || localStorage.getItem("ourday.noInstall")) return;
    if (!deferred && !ios) return;
    const d = document.createElement("div"); d.id = "odInstall";
    d.innerHTML = deferred ? `<span class="t">להוסיף את OurDay למסך הבית?</span><button class="go">הוספה</button><button class="x" aria-label="סגירה">✕</button>`
      : `<span class="t">כדי להוסיף למסך הבית: לוחצים על כפתור השיתוף ואז <b>הוספה למסך הבית</b></span><button class="x" aria-label="סגירה">✕</button>`;
    document.body.appendChild(d);
    d.querySelector(".go")?.addEventListener("click", async () => { d.remove(); deferred.prompt(); await deferred.userChoice.catch(() => {}); deferred = null; });
    d.querySelector(".x").addEventListener("click", () => { d.remove(); try { localStorage.setItem("ourday.noInstall", "1"); } catch {} });
  }
  async function shareLink(button, url, name, feedback) {
    if (button.classList.contains("send") && navigator.share) {
      try { await navigator.share({ title: "OurDay · " + name, url }); return; }
      catch (err) { if (err.name === "AbortError") return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      feedback.textContent = "הקישור של " + name + " הועתק. אפשר להדביק בצ׳אט פרטי.";
    } catch {
      window.prompt("העתיקו את הקישור של " + name, url);
    }
  }

  function openShare() {
    if (document.getElementById("odShare")) return;
    const d = document.createElement("dialog"); d.id = "odShare";
    d.setAttribute("aria-labelledby", "shareTitle");
    d.innerHTML = `<div class="p"><h2 id="shareTitle">שיתוף עם הילדים</h2>
      <p class="w">בחרו שם ושתפו בוואטסאפ בצ׳אט פרטי או סרקו את הקוד. כל קישור פותח את המערכת האישית בלי סיסמה.</p>
      <div class="row"></div><p class="w" role="status">כל מי שמקבל את הקישור יכול לצפות במערכת. לא להעביר הלאה.</p>
      <p class="w">קישור הגיע למי שלא צריך? <a class="rot" target="_blank" rel="noopener">החלפת הקישור של ילד אחד</a> ב־GitHub: Run workflow ← rotate_link.</p>
      <button class="close">סגירה</button></div>`;
    for (const [id, name] of (bundle.docs["snap/current"]?.kids || []).map(k => [k.id, (k.name || "").split(" ")[0]])) {
      const secret = bundle.meta.invites?.[id]?.secret;
      const card = document.createElement("div"); card.className = "c";
      const nm = String(name).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
      card.innerHTML = `<b>${nm}</b>`;
      d.querySelector(".row").append(card);
      if (!secret) { card.append("אין קישור זמין כרגע"); continue; }
      const url = location.origin + location.pathname + "#" + id + "&i=" + secret;
      card.insertAdjacentHTML("beforeend", `<div class="qr"></div>
        <button class="send">שיתוף עם ${nm}</button><button class="copy" aria-label="העתקת קישור עבור ${nm}">העתקת קישור</button>`);
      for (const b of card.querySelectorAll("button")) {
        if (!navigator.share && b.classList.contains("send")) { b.remove(); continue; }
        b.onclick = () => shareLink(b, url, name, d.querySelector('[role="status"]'));
      }
      const draw = () => {
        const q = qrcode(0, "M"); q.addData(url); q.make();
        card.querySelector(".qr").innerHTML = q.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
      };
      if (window.qrcode) draw();
      else d.addEventListener("qrready", draw, { once: true });
    }
    const [owner] = location.hostname.split("."), repo = location.pathname.split("/")[1];
    const rot = d.querySelector(".rot");
    if (location.hostname.endsWith(".github.io") && repo) rot.href = `https://github.com/${owner}/${repo}/actions/workflows/nightly.yml`; else rot.closest("p").remove();
    d.querySelector(".close").onclick = () => d.close();
    d.onclick = e => { if (e.target === d) d.close(); };
    d.onclose = () => d.remove();
    document.body.appendChild(d); d.showModal();
    if (!window.qrcode) {
      const script = document.createElement("script"); script.src = "vendor/qrcode.js";
      script.onload = () => d.dispatchEvent(new Event("qrready"));
      script.onerror = () => d.querySelectorAll(".qr").forEach(el => el.textContent = "הקוד לא זמין");
      document.head.appendChild(script);
    }
  }
  ready.then(() => {
    showInstall();
    if (kidView || APP) return;                  // the phone version has no child links yet
    const top = document.querySelector(".top"), theme = document.getElementById("themeBtn"); if (!top || !theme) return;
    const b = document.createElement("button"); b.className = "ib"; b.id = "shareBtn"; b.setAttribute("aria-label", "שיתוף עם הילדים"); b.title = "שיתוף עם הילדים";
    b.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/></svg>`;
    b.addEventListener("click", openShare);
    top.insertBefore(b, theme);
  });

  window.claude = { use: async name => {
    await ready;
    if (name === "db") return db;
    if (name === "user") return user;
    if (name === "permissions") return permissions;
    return null;                                   // mcp and sample: the nightly job syncs; no AI sort here
  } };
})();
