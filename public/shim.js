// OurDay on GitHub Pages: stands in for the Claude page APIs (db, user, mcp, sample, permissions).
// The nightly job publishes data/ourday.enc, encrypted with the dashboard password; it is decrypted
// here in the browser. Check-offs and settings made on this device are kept on this device.
(() => {
  const KIDS = ["gil", "libby"], DATA = "data/ourday.enc", KEYC = "ourday.key", LOCAL = "ourday.local";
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

  window.claude = { use: async name => {
    await ready;
    if (name === "db") return db;
    if (name === "user") return user;
    if (name === "permissions") return permissions;
    return null;                                   // mcp and sample: the nightly job syncs; no AI sort here
  } };
})();
