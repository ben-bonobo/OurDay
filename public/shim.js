// OurDay on GitHub Pages: stands in for the Claude page APIs (db, user, mcp, sample, permissions).
// The nightly job publishes data/ourday.enc, encrypted with the dashboard password; it is decrypted
// here in the browser. Check-offs and settings made on this device are kept on this device.
(() => {
  const KIDS = ["gil", "libby"], DATA = "data/ourday.enc", KEYC = "ourday.key", LOCAL = "ourday.local", KIDC = "ourday.kid";
  // Install link from the share QR: #gil&k=<key>&s=<salt>. The key never leaves the fragment (not sent to any
  // server); it is saved on this device and removed from the address bar at once.
  (() => {
    const [kid, ...rest] = location.hash.slice(1).split("&");
    const q = new URLSearchParams(rest.join("&"));
    if (!KIDS.includes(kid) || !q.get("k") || !q.get("s")) return;
    const unurl = v => v.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - v.length % 4) % 4);
    try { localStorage.setItem(KEYC, JSON.stringify({ salt: unurl(q.get("s")), k: unurl(q.get("k")) })); localStorage.setItem(KIDC, kid); } catch {}
    history.replaceState(null, "", location.pathname + "#" + kid);
  })();
  const kidView = KIDS.includes(location.hash.slice(1)) ? location.hash.slice(1) : null;
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const tob64 = u => btoa(String.fromCharCode(...new Uint8Array(u)));

  let bundle = { docs: {}, collections: {}, meta: {} }, boxRaw = "", aesKey = null;
  const local = (() => { try { return JSON.parse(localStorage.getItem(LOCAL)) || {}; } catch { return {}; } })();
  local.docs ||= {}; local.cols ||= {};
  const saveLocal = () => { try { localStorage.setItem(LOCAL, JSON.stringify(local)); } catch {} };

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
    try { const c = JSON.parse(localStorage.getItem(KEYC)); if (c && c.salt === box.salt)
      return await crypto.subtle.importKey("raw", b64(c.k), { name: "AES-GCM" }, false, ["decrypt"]); } catch {}
    return null;
  }
  async function fetchBox() {
    const r = await fetch(DATA + "?t=" + Date.now(), { cache: "no-store" });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error("http " + r.status);
    const raw = await r.text(); return { raw, box: JSON.parse(raw) };
  }

  // ---- password gate ----
  const ready = (async () => {
    let wrong = false;
    for (;;) {
      let got;
      try { got = await fetchBox(); } catch { await msg("אין חיבור כרגע. מנסה שוב…", 4000); continue; }
      if (!got) { await msg("עוד אין נתונים. הסנכרון הראשון עדיין לא רץ.", 30000); continue; }
      const { raw, box } = got;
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
  function gate(html) { const d = document.createElement("div"); d.id = "gate"; d.innerHTML = `<form><div class="g-t">OurDay</div>${html}</form>`; document.body.appendChild(d); return d; }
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
    try { const got = await fetchBox(); if (!got || got.raw === boxRaw) return;
      const k = aesKey || await cachedKey(got.box); if (!k) { location.reload(); return; }
      bundle = await decrypt(got.box, k); boxRaw = got.raw; emitAll();
    } catch {}
  }
  setInterval(() => { if (!document.hidden) refresh(); }, 10 * 60e3);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.addEventListener("storage", e => { if (e.key === LOCAL) { try { Object.assign(local, JSON.parse(e.newValue) || {}); } catch {} emitAll(); } });

  const listen = (kind, path, cb) => { const s = { kind, path, cb, last: null }; subs.add(s); setTimeout(() => emit(s), 0); return () => subs.delete(s); };
  const doc = p => ({
    onSnapshot: cb => listen("doc", p, cb),
    get: async () => snapOf(readDoc(p)),
    set: async data => { if (MASHOV.test(p)) return; local.docs[p] = data; saveLocal(); emitAll(); },
  });
  const COLLS = ["done", "inboxRead"];
  const collection = name => ({
    onSnapshot: cb => listen("col", name, cb),
    doc: id => COLLS.includes(name) ? {
      set: async data => { (local.cols[name] ||= {})[id] = data; saveLocal(); emitAll(); },
      delete: async () => { (local.cols[name] ||= {})[id] = null; saveLocal(); emitAll(); },
      get: async () => { const c = readCol(name); return snapOf({ exists: id in c, data: c[id] }); },
    } : doc(name + "/" + id),
  });
  const db = { doc, collection };

  const user = {
    isOwner: async () => !kidView, can: async () => true, canEdit: async () => !kidView,
    me: async () => kidView ? { id: "kid-" + kidView, name: kidView } : { id: "owner", name: "Ben" }, id: async () => "owner",
  };
  const permissions = { state: async () => "granted", request: async () => "granted" };

  // ---- install on a phone: service worker, install button, and (for Ben) the share QR ----
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  let deferred = null;
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferred = e; showInstall(); });
  window.addEventListener("appinstalled", () => { deferred = null; document.getElementById("odInstall")?.remove(); });
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const css = document.createElement("style");
  css.textContent = `#odInstall{position:fixed;inset-inline:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:60;display:flex;gap:10px;align-items:center;padding:12px 14px;border-radius:14px;background:var(--raised,#fff);color:var(--hi,#141418);box-shadow:0 6px 24px rgba(0,0,0,.18);direction:rtl;font:15px Heebo,system-ui,sans-serif}
#odInstall .t{flex:1}#odInstall button{font:inherit;border:0;border-radius:10px;padding:10px 14px;background:#5B45C2;color:#fff;font-weight:600}#odInstall .x{background:transparent;color:var(--mid,#666);padding:10px}
#odShare{position:fixed;inset:0;z-index:80;display:grid;place-items:center;background:rgba(0,0,0,.45);direction:rtl;font:15px Heebo,system-ui,sans-serif}
#odShare .p{width:min(420px,92vw);max-height:92vh;overflow:auto;background:var(--bg,#F6F6F8);color:var(--hi,#141418);border-radius:18px;padding:18px;display:grid;gap:14px}
#odShare h2{margin:0;font-size:20px}#odShare .w{margin:0;color:var(--mid,#555);font-size:14px}#odShare .row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
#odShare .c{background:#fff;border-radius:14px;padding:10px;display:grid;gap:8px;justify-items:center;color:#141418}#odShare .c svg{width:100%;height:auto}
#odShare button{font:inherit;border:0;border-radius:10px;padding:10px 12px;background:var(--raised,#e9e9ef);color:inherit}#odShare .close{background:#5B45C2;color:#fff;font-weight:600}`;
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
  const toUrl = v => v.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  function kidLink(kid) {
    const c = JSON.parse(localStorage.getItem(KEYC) || "null"); if (!c) return null;
    return location.origin + location.pathname + "#" + kid + "&k=" + toUrl(c.k) + "&s=" + toUrl(c.salt);
  }
  async function openShare() {
    if (!window.qrcode) await new Promise((res, rej) => { const s = document.createElement("script"); s.src = "vendor/qrcode.js"; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    const card = (kid, he) => { const url = kidLink(kid); const q = qrcode(0, "M"); q.addData(url); q.make();
      return `<div class="c"><b>${he}</b>${q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}<button data-u="${url}">העתקת קישור</button></div>`; };
    const d = document.createElement("div"); d.id = "odShare";
    d.innerHTML = `<div class="p" role="dialog" aria-label="התקנה בטלפון של הילדים"><h2>התקנה בטלפון של הילדים</h2>
      <p class="w">סורקים במצלמה, הדף נפתח במסך של הילד בלי סיסמה, ואז מוסיפים למסך הבית.</p>
      <p class="w"><b>הקוד פותח את הנתונים כמו סיסמה.</b> להראות רק לגיל וליבי, לא לצלם ולא לשלוח בקבוצות. אם הוא דלף, מחליפים את סיסמת הדשבורד ב-GitHub.</p>
      <div class="row">${card("gil", "גיל")}${card("libby", "ליבי")}</div><button class="close">סגירה</button></div>`;
    document.body.appendChild(d);
    d.addEventListener("click", async e => {
      const u = e.target.closest("button[data-u]"); if (u) { try { await navigator.clipboard.writeText(u.dataset.u); u.textContent = "הועתק"; } catch {} return; }
      if (e.target === d || e.target.closest(".close")) d.remove();
    });
  }
  ready.then(() => {
    showInstall();
    if (kidView) return;
    const top = document.querySelector(".top"), theme = document.getElementById("themeBtn"); if (!top || !theme) return;
    const b = document.createElement("button"); b.className = "ib"; b.id = "shareBtn"; b.setAttribute("aria-label", "התקנה בטלפון של הילדים"); b.title = "התקנה בטלפון של הילדים";
    b.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/></svg>`;
    b.addEventListener("click", () => openShare().catch(() => {}));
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
