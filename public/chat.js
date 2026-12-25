// OurDay teacher chat: Mashov mail as a simple chat, parent devices only.
// Talks to the chat Worker (worker/chat.mjs) with the parent token that shim.js exposes as window.odChat.
// Nothing is stored on the device: conversations load live when opened.
(() => {
  const MAX_FILES = 5, MAX_BYTES = 10 * 1024 * 1024, UNDO_MS = 5000;
  const ACCEPT = ".pdf,.doc,.docx,.xlsx,.pptx,.txt,image/*";
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const ico = d => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    back: ico('<path d="M9 6l6 6-6 6"/>'), close: ico('<path d="M6 6l12 12M18 6L6 18"/>'), clip: ico('<path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/>'),
    send: ico('<path d="M20 12H5m6-6-6 6 6 6"/>'), plus: ico('<path d="M12 5v14M5 12h14"/>'), down: ico('<path d="M12 4v12m-5-5 5 5 5-5M5 20h14"/>'),
    chev: ico('<path d="M15 6l-6 6 6 6"/>'), chat: ico('<path d="M4 5h16v11H9l-5 4z"/>'), check: ico('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  };
  const ERR = {
    "no mashov login": "צריך להעביר את פרטי משו״ב לשירות הצ׳אט. ההוראות ב־docs/setup.md.",
    "login paused": "משו״ב סירב להתחברות, אז ההתחברות נעצרה לשעה כדי לא לנעול את החשבון.",
    "daily limit": "נשלחו כבר 20 הודעות היום. אפשר לשלוח שוב מחר.",
    "replies closed": "המורה סגר/ה את האפשרות להשיב בשיחה הזו.", "not a teacher": "אפשר לכתוב רק למורים.",
    "file not allowed": "הקובץ לא נתמך. אפשר PDF, תמונה, Word, Excel או PowerPoint עד 10MB.",
    "too many files": "עד 5 קבצים בהודעה.", "too long": "ההודעה ארוכה מדי.", "unknown token": "הקישור לצ׳אט התחלף. רעננו את הדף.",
  };
  const errText = code => ERR[code] || (/^mashov/.test(code || "") ? "משו״ב לא ענה כרגע. נסו שוב עוד מעט." : "אין חיבור כרגע. נסו שוב.");

  const css = `
#chatEntry{display:flex;align-items:center;gap:12px;width:100%;margin-top:16px;padding:14px 16px;min-height:64px;background:var(--surface);border:1px solid var(--line);border-radius:16px;color:var(--hi);font:500 19px var(--ui);text-align:start;cursor:pointer}
#chatEntry:hover{background:var(--raised)}#chatEntry .oc-ci{color:var(--accent);display:grid}#chatEntry>span:nth-child(2){flex:1;min-width:0}#chatEntry .oc-cs{color:var(--lo);font:400 15px var(--ui);display:block}
#chatEntry .oc-cn{margin-inline-start:auto;min-width:24px;height:24px;padding:0 7px;border-radius:12px;background:var(--accent);color:#fff;font:600 14px/24px var(--ui);text-align:center}
#chatEntry .oc-chev{color:var(--lo);display:grid}
#chat [hidden]{display:none!important}
#chat{position:fixed;inset:0;z-index:45;background:var(--bg);color:var(--hi);display:flex;flex-direction:column;font:400 18px/1.45 var(--ui);direction:rtl;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);animation:chIn .26s cubic-bezier(.16,1,.3,1)}
@keyframes chIn{from{transform:translateY(16px);opacity:0}}
#chat .oc-ch{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line);min-height:64px}
#chat .oc-ch .oc-tt{flex:1;min-width:0}#chat .oc-ch b{display:block;font:600 19px/1.25 var(--ui);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#chat .oc-ch small{display:block;color:var(--lo);font:400 14px var(--ui);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#chat .oc-ib{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;color:var(--mid);background:none;border:0;cursor:pointer;flex:none}
#chat .oc-ib:hover{background:var(--raised);color:var(--hi)}
#chat .oc-cb{flex:1;overflow-y:auto;padding:12px;overscroll-behavior:contain}
#chat .oc-row{display:flex;align-items:center;gap:12px;width:100%;padding:12px;min-height:72px;border:1px solid var(--line);border-radius:14px;background:var(--surface);color:var(--hi);text-align:start;cursor:pointer;margin-bottom:8px;font:inherit;animation:chRow .3s cubic-bezier(.16,1,.3,1) backwards}
@keyframes chRow{from{transform:translateY(6px);opacity:0}}
#chat .oc-row:hover{background:var(--raised)}#chat .oc-row .oc-av{width:40px;height:40px;border-radius:50%;background:var(--raised);display:grid;place-items:center;font-weight:600;color:var(--accent);flex:none}
#chat .oc-row .oc-rt{flex:1;min-width:0}#chat .oc-row .oc-nm{display:flex;gap:8px;align-items:baseline}#chat .oc-row .oc-nm b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#chat .oc-row .oc-nm time{margin-inline-start:auto;color:var(--lo);font-size:14px;white-space:nowrap;font-variant-numeric:tabular-nums}
#chat .oc-row .oc-sb{color:var(--mid);font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:flex;gap:6px;align-items:center}
#chat .oc-row.oc-un .oc-nm b,#chat .oc-row.oc-un .oc-sb{color:var(--hi);font-weight:600}#chat .oc-row .oc-dot{width:9px;height:9px;border-radius:50%;background:var(--accent);flex:none}
#chat .oc-row .oc-sb svg{width:16px;height:16px;flex:none;color:var(--lo)}
#chat .oc-row .oc-sub{color:var(--lo);font:400 14px var(--ui)}
#chat .oc-ft{padding:12px;border-top:1px solid var(--line)}
#chat .oc-pri{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:52px;border-radius:26px;background:var(--accent);color:#fff;font:600 18px var(--ui);border:0;cursor:pointer}
#chat .oc-pri:active,#chat .oc-send:active{transform:scale(.97)}
#chat .oc-muted{color:var(--lo);font-size:15px;text-align:center;padding:12px}
#chat .oc-more{display:block;margin:4px auto 12px;padding:10px 18px;border-radius:20px;border:1px solid var(--line);background:none;color:var(--mid);font:500 16px var(--ui);cursor:pointer}
#chat .oc-day{align-self:center;margin:8px 0;padding:2px 12px;border-radius:12px;background:var(--raised);color:var(--mid);font-size:13px}
#chat .oc-msgs{display:flex;flex-direction:column;gap:6px}
#chat .oc-bub{max-width:min(82%,560px);padding:10px 14px;border-radius:16px;border:1px solid var(--line);background:var(--surface);align-self:flex-start;overflow-wrap:anywhere}
#chat .oc-bub .oc-tx{white-space:pre-wrap}
#chat .oc-bub.oc-me{align-self:flex-end;background:var(--accent-soft);border-color:transparent}
#chat .oc-bub .oc-who{display:block;font:600 14px var(--ui);color:var(--accent);margin-bottom:2px}
#chat .oc-bub .oc-meta{display:flex;gap:6px;align-items:center;justify-content:flex-end;color:var(--lo);font-size:13px;margin-top:4px;font-variant-numeric:tabular-nums}
#chat .oc-bub .oc-meta svg{width:15px;height:15px;color:var(--accent)}
#chat .oc-bub.oc-pending{opacity:.7}#chat .oc-bub.oc-fail{border-color:var(--neg)}
#chat .oc-file{display:flex;align-items:center;gap:8px;width:100%;margin-top:8px;padding:8px 10px;min-height:44px;border-radius:10px;background:var(--raised);border:0;color:var(--hi);font:500 15px var(--ui);text-align:start;cursor:pointer}
#chat .oc-file svg{color:var(--accent);flex:none;width:18px;height:18px}#chat .oc-file span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#chat .oc-comp{display:flex;gap:8px;align-items:flex-end}
#chat textarea,#chat input[type=text],#chat input[type=search]{flex:1;min-height:48px;max-height:160px;padding:12px 16px;border-radius:24px;border:1px solid var(--line);background:var(--surface);color:var(--hi);font:400 17px/1.4 var(--ui);resize:none;width:100%;box-sizing:border-box}
#chat textarea:focus,#chat input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
#chat input[type=search]{border-radius:14px;margin-bottom:10px}
#chat .oc-send{width:48px;height:48px;border-radius:50%;background:var(--accent);color:#fff;border:0;display:grid;place-items:center;flex:none;cursor:pointer}
#chat .oc-send:disabled{opacity:.4;cursor:default}
#chat .oc-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}#chat .oc-chips:empty{display:none}
#chat .oc-chip{display:flex;align-items:center;gap:6px;padding:4px 6px 4px 12px;border-radius:16px;background:var(--raised);font-size:14px;max-width:100%}
#chat .oc-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#chat .oc-chip button{width:32px;height:32px;border:0;background:none;color:var(--lo);border-radius:50%;cursor:pointer}
#chat .oc-note{color:var(--mid);font-size:15px;padding:4px 4px 10px}#chat .oc-err{color:var(--neg);font-size:15px;padding:0 4px 8px}
#chat .oc-undo{display:flex;align-items:center;gap:12px;padding:10px 14px;margin-bottom:8px;border-radius:12px;background:var(--raised);font-size:16px}
#chat .oc-undo button{margin-inline-start:auto;background:none;border:0;color:var(--accent);font:600 16px var(--ui);cursor:pointer;min-height:40px}
#chat .oc-sk{height:72px;border-radius:14px;background:var(--surface);margin-bottom:8px;animation:chPulse 1.2s ease-in-out infinite alternate}
@keyframes chPulse{to{opacity:.5}}
#chat .oc-tx{-webkit-user-select:text;user-select:text}
#chatDim{position:fixed;inset:0;z-index:44;background:rgba(0,0,0,.35);animation:chFade .2s ease-out}
@keyframes chFade{from{opacity:0}}
@media (max-width:719px){#chatDim{display:none}}
@media (min-width:720px){
#chat{inset:auto;inset-block-end:24px;inset-inline-end:24px;width:420px;height:min(720px,calc(100dvh - 48px));padding:0;font-size:17px;border:1px solid var(--line);border-radius:16px;overflow:hidden;
  box-shadow:0 16px 48px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.04);transform-origin:bottom left;animation:chPop .24s cubic-bezier(.16,1,.3,1)}
@keyframes chPop{from{transform:translateY(12px) scale(.98);opacity:0}}
#chat .oc-ch{min-height:60px;padding:8px 10px}#chat .oc-row{min-height:64px}}
@media (prefers-reduced-motion:reduce){#chat,#chat .oc-row,#chatDim{animation:none}}`;

  let cfg = null, view = null, threads = [], more = false, next = { inbox: 0, sent: 0 }, teachers = null, poll = 0;
  const $ = s => document.querySelector(s);

  async function call(op, data = {}) {
    const r = await fetch(cfg.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: cfg.token, op, ...data }) });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || "network"); }
    return op === "file" ? r : r.json();
  }
  async function sendForm(payload, files) {
    const fd = new FormData(); fd.append("token", cfg.token); fd.append("op", "send"); fd.append("payload", JSON.stringify(payload));
    for (const f of files) fd.append("files", f, f.name);
    const r = await fetch(cfg.url, { method: "POST", body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "network");
    return j;
  }

  // Mashov times are Israel wall-clock without a zone.
  function when(at, full) {
    if (!at) return "";
    const d = new Date(String(at).slice(0, 19) + "Z"), now = new Date(Date.now() + 2 * 3600e3);
    const day = x => x.toISOString().slice(0, 10), hm = String(at).slice(11, 16);
    if (day(d) === day(now)) return hm;
    const y = new Date(now); y.setUTCDate(y.getUTCDate() - 1);
    const dd = day(d) === day(y) ? "אתמול" : `${d.getUTCDate()}.${d.getUTCMonth() + 1}`;
    return full ? `${dd} ${hm}` : dd;
  }
  const dayLabel = at => { const w = when(at); return /:/.test(w) ? "היום" : w; };

  function entry() {
    const pane = $("#pane-msg"); if (!pane) return;
    let b = $("#chatEntry");
    if (!cfg) { b?.remove(); return; }
    if (!b) {
      b = document.createElement("button"); b.id = "chatEntry"; b.type = "button";
      b.innerHTML = `<span class="oc-ci">${I.chat}</span><span>שיחות עם מורים<span class="oc-cs">כתיבה וקבצים דרך משו״ב</span></span><span class="oc-cn" hidden></span><span class="oc-chev">${I.chev}</span>`;
      b.addEventListener("click", () => open());
      pane.prepend(b);
    }
  }
  function badge() { const n = threads.filter(t => t.unread).length, c = $("#chatEntry .oc-cn"); if (c) { c.hidden = !n; c.textContent = n; } }

  function shell(head, body, foot = "") {
    if (undoTimer) { clearTimeout(undoTimer); undoTimer = 0; }   // leaving a composer cancels its queued send
    let el = $("#chat");
    if (!el) {
      const dim = document.createElement("div"); dim.id = "chatDim"; dim.addEventListener("click", () => close()); document.body.appendChild(dim);   // desktop: a click outside the window closes it
      el = document.createElement("div"); el.id = "chat"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "שיחות עם מורים");
      document.body.appendChild(el); document.documentElement.style.overflow = "hidden";
    }
    el.innerHTML = `<div class="oc-ch">${head}</div><div class="oc-cb">${body}</div>${foot ? `<div class="oc-ft">${foot}</div>` : ""}`;
    return el;
  }
  function close() { clearInterval(poll); if (undoTimer) { clearTimeout(undoTimer); undoTimer = 0; } $("#chat")?.remove(); $("#chatDim")?.remove(); document.documentElement.style.overflow = ""; view = null; $("#chatEntry")?.focus(); }

  async function open() { view = "list"; renderList(true); await loadThreads(); }
  async function loadThreads(append) {
    try {
      const r = await call("threads", append ? { inboxSkip: next.inbox, sentSkip: next.sent } : {});
      threads = append ? [...threads, ...r.threads.filter(t => !threads.some(o => o.cid === t.cid))] : r.threads;
      more = r.more; next = r.next || { inbox: threads.length, sent: threads.length };
      badge(); if (view === "list") renderList();
    } catch (e) { if (view === "list") renderList(false, errText(e.message)); }
  }
  function renderList(loading, err) {
    const rows = threads.map((t, i) => `<button class="oc-row${t.unread ? " oc-un" : ""}" data-cid="${esc(t.cid)}" style="animation-delay:${Math.min(i, 12) * 30}ms">
      <span class="oc-av" aria-hidden="true">${esc((t.from || "?").trim()[0] || "?")}</span>
      <span class="oc-rt"><span class="oc-nm"><b>${esc(t.mine ? "אני" : t.from)}</b><time>${esc(when(t.at))}</time></span>
      <span class="oc-sb">${t.unread ? '<span class="oc-dot" aria-label="לא נקרא"></span>' : ""}${t.files ? I.clip : ""}<span>${esc(t.subject || "ללא נושא")}</span></span></span></button>`).join("");
    const body = loading ? '<div class="oc-sk"></div><div class="oc-sk"></div><div class="oc-sk"></div>'
      : err ? `<p class="oc-err" role="alert">${esc(err)}</p><button class="oc-more" data-retry>נסו שוב</button>`
      : (rows || '<p class="oc-muted">אין עדיין שיחות.</p>') + (more ? '<button class="oc-more" data-more>עוד שיחות</button>' : "");
    const el = shell(`<div class="oc-tt"><b>שיחות עם מורים</b><small>נשלח ממשו״ב בשמך · רק בתצוגת הורה</small></div><button class="oc-ib" data-close aria-label="סגירה">${I.close}</button>`,
      body, `<button class="oc-pri" data-new>${I.plus}הודעה חדשה</button>`);
    el.querySelector(".oc-cb").addEventListener("click", e => {
      const row = e.target.closest("[data-cid]"); if (row) return openThread(row.dataset.cid);
      if (e.target.closest("[data-more]")) loadThreads(true);
      if (e.target.closest("[data-retry]")) { renderList(true); loadThreads(); }
    });
  }

  async function openThread(cid) {
    view = cid; clearInterval(poll);
    const t = threads.find(x => x.cid === cid);
    shell(head(t?.mine ? "שיחה" : t?.from || "שיחה", t?.subject || ""), '<div class="oc-sk"></div><div class="oc-sk"></div>');
    const load = async () => {
      try {
        const c = await call("thread", { cid });
        if (view !== cid) return;
        if (t) t.unread = false; badge();
        renderThread(c);
      } catch (e) { if (view === cid && !$("#chat .oc-bub")) shell(head("שיחה", ""), `<p class="oc-err" role="alert">${esc(errText(e.message))}</p>`); }
    };
    await load();
    poll = setInterval(() => { if (!document.hidden && view === cid && !$("#chat textarea")?.value && !pending.length && !undoTimer) load(); }, 60_000);
  }
  const head = (name, sub) => `<button class="oc-ib" data-back aria-label="חזרה">${I.back}</button><div class="oc-tt"><b>${esc(name)}</b><small>${esc(sub)}</small></div><button class="oc-ib" data-close aria-label="סגירה">${I.close}</button>`;

  function bubble(m) {
    const files = m.files.map(f => `<button class="oc-file" data-mid="${esc(m.mid)}" data-fid="${esc(f.fid)}" data-name="${esc(f.name)}">${I.down}<span>${esc(f.name)}</span></button>`).join("");
    return `<div class="oc-bub${m.mine ? " oc-me" : ""}${m.state ? " oc-" + m.state : ""}">${m.mine ? "" : `<span class="oc-who">${esc(m.from)}</span>`}<span class="oc-tx">${esc(m.text)}</span>${files}
      <span class="oc-meta">${m.state === "pending" ? "שולח…" : m.state === "fail" ? "לא נשלח" : esc(when(m.at, true))}${m.mine && !m.state ? I.check : ""}</span></div>`;
  }
  let current = null;
  function renderThread(c) {
    current = c;
    const other = c.messages.find(m => !m.mine);
    let last = "", html = "";
    for (const m of c.messages) { const d = dayLabel(m.at); if (d !== last) { html += `<span class="oc-day">${esc(d)}</span>`; last = d; } html += bubble(m); }
    const foot = c.canReply ? composer() : '<p class="oc-note">אי אפשר להשיב בשיחה הזו (המורה סגר/ה תשובות, או שזו הודעה כללית).</p>';
    const el = shell(head(other?.from || "שיחה", c.subject), `<div class="oc-msgs">${html}</div>`, foot);
    wire(el, { cid: c.cid });
    const cb = el.querySelector(".oc-cb"); cb.scrollTop = cb.scrollHeight;
  }

  // ---- composing (reply or new message) ----
  let pending = [], undoTimer = 0, preparing = 0, gen = 0;   // preparing: photos still turning into JPEG; Send waits for them
  const composer = (subject) => `${subject ? '<input type="text" data-subject placeholder="נושא (לא חובה)" maxlength="120" style="margin-bottom:8px">' : ""}
    <p class="oc-err" data-err role="alert" hidden></p><div class="oc-undo" data-undo hidden><span>נשלח בעוד 5 שניות</span><button type="button" data-cancel>ביטול</button></div>
    <div class="oc-chips" data-chips></div>
    <div class="oc-comp"><button class="oc-ib" data-attach aria-label="צירוף קובץ">${I.clip}</button>
    <textarea rows="1" data-text placeholder="כתיבת הודעה…" aria-label="הודעה" maxlength="4000"></textarea>
    <button class="oc-send" data-send aria-label="שליחה" disabled>${I.send}</button>
    <input type="file" data-file accept="${ACCEPT}" multiple hidden></div>`;
  function chips(el) {
    el.querySelector("[data-chips]").innerHTML = pending.map((f, i) => `<span class="oc-chip"><span><bdi>${esc(f.name)}</bdi> · ${f.size < 1048576 ? Math.max(1, Math.round(f.size / 1024)) + "KB" : (f.size / 1048576).toFixed(1) + "MB"}</span><button type="button" data-rm="${i}" aria-label="הסרת ${esc(f.name)}">✕</button></span>`).join("");
    ready(el);
  }
  function ready(el) { const b = el.querySelector("[data-send]"); if (b) b.disabled = !!undoTimer || preparing > 0 || (!el.querySelector("[data-text]").value.trim() && !pending.length); }
  // While a send is queued, nothing in it can change: text, subject, attach and remove are all locked.
  function lock(el, on) { el.querySelectorAll("[data-text],[data-subject],[data-attach],[data-rm]").forEach(x => x.disabled = on); ready(el); }
  function showErr(el, text) { const p = el.querySelector("[data-err]"); p.hidden = !text; p.textContent = text || ""; }

  // iPhone photos come as HEIC, and big photos would pass 10MB: re-encode images as JPEG on the device.
  async function prepare(f) {
    if (!/^image\//.test(f.type) || (/^image\/(jpeg|png|gif|webp)$/.test(f.type) && f.size <= MAX_BYTES)) return f;
    const url = URL.createObjectURL(f);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const k = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise(res => c.toBlob(res, "image/jpeg", 0.85));
      return new File([blob], f.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
    } catch { return f; } finally { URL.revokeObjectURL(url); }
  }

  function wire(el, target) {
    pending = []; undoTimer = 0; preparing = 0; const mine = ++gen;   // a newer composer makes this one's late photos drop
    const text = el.querySelector("[data-text]"), file = el.querySelector("[data-file]");
    if (!text) return;
    text.addEventListener("input", () => { text.style.height = "auto"; text.style.height = Math.min(160, text.scrollHeight) + "px"; ready(el); });
    text.addEventListener("keydown", e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) el.querySelector("[data-send]").click(); });
    el.querySelector("[data-attach]").addEventListener("click", () => { if (!undoTimer) file.click(); });
    file.addEventListener("change", async () => {
      showErr(el, ""); const picked = [...file.files]; file.value = "";
      preparing++; ready(el);
      try { for (const f0 of picked) {
        if (pending.length >= MAX_FILES) { showErr(el, ERR["too many files"]); break; }
        const f = await prepare(f0);
        if (mine !== gen) return;
        if (f.size > MAX_BYTES) { showErr(el, `${f0.name}: גדול מ־10MB.`); continue; }
        pending.push(f);
      } } finally { if (mine === gen) { preparing = Math.max(0, preparing - 1); chips(el); } }
    });
    el.querySelector("[data-chips]").addEventListener("click", e => { const b = e.target.closest("[data-rm]"); if (b && !undoTimer) { pending.splice(+b.dataset.rm, 1); chips(el); } });
    el.querySelector("[data-cancel]").addEventListener("click", () => { clearTimeout(undoTimer); undoTimer = 0; el.querySelector("[data-undo]").hidden = true; lock(el, false); text.focus(); });
    el.querySelector("[data-send]").addEventListener("click", () => {
      const body = text.value.trim(); if (preparing || (!body && !pending.length)) return;
      if (!target.cid && !target.to) return showErr(el, "בחרו מורה.");
      // Freeze what goes out now, so nothing typed or attached in another composer can join this send.
      const files = pending.slice(), subject = el.querySelector("[data-subject]")?.value.trim() || "";
      showErr(el, ""); el.querySelector("[data-undo]").hidden = false;
      undoTimer = setTimeout(() => go(el, target, body, files, subject), UNDO_MS); lock(el, true);
    });
  }
  async function go(el, target, body, files, subject) {
    undoTimer = 0;
    el.querySelector("[data-undo]").hidden = true;
    const mine = { mine: true, text: body, files: files.map(f => ({ name: f.name })), state: "pending" };
    const msgs = el.querySelector(".oc-msgs");
    if (msgs) { msgs.insertAdjacentHTML("beforeend", bubble(mine)); el.querySelector(".oc-cb").scrollTop = 1e9; }
    try {
      const r = await sendForm(target.cid ? { cid: target.cid, body } : { to: target.to, subject, body }, files);
      pending = [];
      if (r.cid) { await loadThreads(); view = null; return openThread(r.cid); }
    } catch (e) {
      msgs?.lastElementChild?.remove();
      lock(el, false);                                          // the composer keeps its text and files, editable again
      showErr(el, errText(e.message));
    }
  }

  async function newMessage() {
    view = "new"; clearInterval(poll);
    shell(head("הודעה חדשה", "למי לכתוב?"), '<div class="oc-sk"></div><div class="oc-sk"></div>');
    try { teachers ||= (await call("teachers")).teachers; } catch (e) { return shell(head("הודעה חדשה", ""), `<p class="oc-err" role="alert">${esc(errText(e.message))}</p>`); }
    if (view !== "new") return;
    const list = q => teachers.filter(t => !q || (t.name + " " + t.subject).includes(q))
      .map(t => `<button class="oc-row" data-to="${esc(t.id)}"><span class="oc-av" aria-hidden="true">${esc(t.name[0] || "?")}</span><span class="oc-rt"><span class="oc-nm"><b>${esc(t.name)}</b></span><span class="oc-sub">${esc(t.subject || "מורה")}</span></span></button>`).join("") || '<p class="oc-muted">לא נמצא מורה בשם הזה.</p>';
    const el = shell(head("הודעה חדשה", "למי לכתוב?"), `<input type="search" data-q placeholder="חיפוש מורה או מקצוע" aria-label="חיפוש מורה"><div data-list>${list("")}</div>`);
    const q = el.querySelector("[data-q]"); q.focus();
    q.addEventListener("input", () => { el.querySelector("[data-list]").innerHTML = list(q.value.trim()); });
    el.querySelector("[data-list]").addEventListener("click", e => { const b = e.target.closest("[data-to]"); if (b) compose(teachers.find(t => t.id === b.dataset.to)); });
  }
  function compose(t) {
    view = "compose";
    const el = shell(head(t.name, t.subject || "מורה"), `<div class="oc-msgs"></div><p class="oc-muted">ההודעה תישלח ממשו״ב בשמך אל ${esc(t.name)} בלבד.</p>`, composer(true));
    wire(el, { to: t.id }); el.querySelector("[data-text]").focus();
  }

  async function download(btn) {
    btn.disabled = true;
    try {
      const r = await call("file", { mid: btn.dataset.mid, fid: btn.dataset.fid, name: btn.dataset.name });
      const url = URL.createObjectURL(await r.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: btn.dataset.name, target: "_blank", rel: "noopener" });
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { alertLine(errText(e.message)); } finally { btn.disabled = false; }
  }
  function alertLine(t) { const cb = $("#chat .oc-cb"); if (cb) cb.insertAdjacentHTML("afterbegin", `<p class="oc-err" role="alert">${esc(t)}</p>`); }

  document.addEventListener("click", e => {
    if (!e.target.closest("#chat")) return;
    if (e.target.closest("[data-close]")) close();
    else if (e.target.closest("[data-back]")) { clearInterval(poll); view = "list"; renderList(!threads.length); if (!threads.length) loadThreads(); }
    else if (e.target.closest("[data-new]")) newMessage();
    else { const f = e.target.closest(".oc-file[data-mid]"); if (f) download(f); }
  });
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !$("#chat")) return;
    if (undoTimer) return $("#chat [data-cancel]")?.click();
    view === "list" ? close() : $("#chat [data-back]")?.click();
  });

  const style = document.createElement("style"); style.textContent = css; document.head.appendChild(style);
  function setup() {
    const next = window.odChat || null;
    if (JSON.stringify(next) === JSON.stringify(cfg)) return;
    cfg = next; entry();
    if (!cfg) { close(); return; }
    loadThreads();                                     // fills the unread badge
  }
  window.addEventListener("odchat", setup);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup); else setup();
})();
