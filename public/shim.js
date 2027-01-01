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
  if (kidView && params.length) history.replaceState(null, "", location.pathname + "#" + kidView);
  window.addEventListener("hashchange", () => location.reload());
  const keySlot = kidView ? KEYC + "." + kidView : KEYC;
  const localSlot = kidView ? LOCAL + "." + kidView : LOCAL;
  if (kidView && localStorage.getItem(KIDC)) localStorage.removeItem(KEYC);
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const tob64 = u => btoa(String.fromCharCode(...new Uint8Array(u)));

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

  // ---- password gate ----
  const ready = (async () => {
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
  const COLLS = ["done", "inboxRead", "calAdded", "looks"];
  const collection = name => ({
    onSnapshot: cb => listen("col", name, cb),
    doc: id => COLLS.includes(name) ? {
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
    if (kidView) return;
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
