// Personal looks on the page: the picker, the header worlds and the celebrations.
// Loaded before the page script; uses the page's globals (S, $, esc, render, toast, tone, allKids) only when called.
// Who can change what: a child's page changes only that child's look (its link carries no other channel);
// the parent page changes the parents' looks and, for setting up or undoing, each child's too.
const LK = window.OurDayLooks;
// Names and boy/girl wording come from the data (first name; "g" from family.json), never from the code.
// The parents' names follow the family setup (⚙ → מבנה המשפחה): "אבא" and "אמא" unless the family chose otherwise.
const LK_PARENT = new Proxy({}, { get: (_, w) => (window.odHomes?.().labels || { dad: "אבא", mom: "אמא" })[w] });
const lkParents = () => LK.PARENTS.filter(p => (window.odHomes?.().slots || LK.PARENTS).includes(p));
const lkKid = w => allKids().find(k => k.id === w);
const lkName = w => LK_PARENT[w] || (lkKid(w)?.name || "").split(" ")[0];
const lkSelf = w => ({ m: ["יכול", "שלו", "אתה יכול"], f: ["יכולה", "שלה", "את יכולה"] })[lkKid(w)?.g] || ["יכול/ה", "שלו/שלה", "את/ה יכול/ה"];
const lkReduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Synced choices (the "looks" collection, "<who>.<field>" -> {value}) on top of the copy in the nightly data.
function lookOf(who) {
  return LK.resolve(who, S.snap?.looks?.[who], LK.group(S.lookDocs || {})[who]);
}
const lookSig = () => JSON.stringify([...LK.KIDS, "dad", "mom", "parents"].map(w => [w, lookOf(w)]));
function applyLooks() {
  LK.configure(allKids(), S.snap?.family);
  let el = document.getElementById("lookCss");
  if (!el) { el = document.createElement("style"); el.id = "lookCss"; document.head.append(el); }
  const looks = Object.fromEntries([...LK.KIDS, ...LK.PARENTS].map(w => [w, lookOf(w)]));
  el.textContent = LK.css(looks);
  const sig = lookSig();
  if (sig === applyLooks.sig) return false;
  applyLooks.sig = sig;
  return true;
}
// Sounds follow the person using the device: the child on its own page, the parents' setting on the parent page.
const soundOn = () => lookOf(S.lock || (S.parent ? "parents" : LK.KIDS[0] || "parents")).sound !== "off";

// ---- header worlds (built once per world, reused so animations don't restart on re-render) ----
const WORLD_HTML = {};
function worldDeco(world) {
  if (WORLD_HTML[world] != null) return WORLD_HTML[world];
  const r = (a, b) => (a + Math.random() * (b - a)).toFixed(2);
  let h = "";
  if (world === "space") {
    for (let i = 0; i < 9; i++) h += `<span class="star" style="left:${r(4,62)}%;top:${r(8,82)}%;--s:${r(8,14)}px;--d:${r(1.8,3.6)}s;--dl:${r(0,3)}s">✦</span>`;
    h += `<span class="planet">🪐</span><span class="trail" style="--t:30%;--dl:1s"></span><span class="trail" style="--t:68%;--dl:4.5s"></span>`;
  } else if (world === "paws") {
    [[10,70,-20],[17,42,-10],[24,66,-25],[31,38,-12],[38,62,-22]].forEach(([x,y,rot],i) => h += `<span class="paw" style="left:${x}%;top:${y}%;--r:${rot}deg;--dl:${i*.45}s">🐾</span>`);
    for (let i = 0; i < 5; i++) h += `<span class="heart" style="left:${r(44,66)}%;--s:${r(10,16)}px;--d:${r(4,6.5)}s;--dl:${r(0,5)}s;--x:${r(-12,12)}px">${["💗","💖","✨"][i%3]}</span>`;
  } else if (world === "ocean") {
    for (let i = 0; i < 7; i++) h += `<span class="heart bub" style="left:${r(6,64)}%;--s:${r(8,15)}px;--d:${r(4,7)}s;--dl:${r(0,6)}s;--x:${r(-8,8)}px"></span>`;
    h += `<span class="fish" style="--t:62%;--dl:0s">🐠</span><span class="fish" style="--t:78%;--dl:5.5s;--s:14px">🐟</span>`;
  } else if (world === "garden") {
    for (let i = 0; i < 6; i++) h += `<span class="leaf" style="left:${r(4,64)}%;--s:${r(11,16)}px;--d:${r(5,8)}s;--dl:${r(0,6)}s;--x:${r(-14,14)}px">${["🍃","🌸","🍃"][i%3]}</span>`;
    h += `<span class="planet bee">🐝</span>`;
  }
  return WORLD_HTML[world] = h ? `<span class="deco" aria-hidden="true">${h}</span>` : "";
}

// ---- celebrations ----
function lookParty(kid, { preview = false, canvas = null } = {}) {
  const { party, icon } = lookOf(kid);
  if (party === "calm" || lkReduce()) return;
  const c = canvas || $("#fx"), x = c.getContext("2d"), dpr = Math.min(2, devicePixelRatio || 1);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cs = getComputedStyle(document.documentElement);
  const kc = cs.getPropertyValue("--" + kid).trim() || "#5B45C2";
  const cols = [kc, "#FFC53D", "#3FB950", "#58A6FF", "#FF7A45", cs.getPropertyValue("--" + (LK.KIDS.find(k => k !== kid) || kid)).trim() || kc];
  const emojis = [icon, "⭐", "✨"], P = [], W = innerWidth, H = innerHeight;
  let life = 170;
  if (party === "confetti") {
    for (const s of [-1, 1]) for (let i = 0; i < (preview ? 50 : 90); i++) P.push({ x: s < 0 ? -10 : W + 10, y: H * .75, vx: (s < 0 ? 1 : -1) * (4 + Math.random() * 7), vy: -(9 + Math.random() * 9),
      g: .32, w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, r: Math.random() * 6, vr: (Math.random() - .5) * .3, c: cols[i % cols.length], e: i % 9 === 0 ? emojis[i % 3] : null });
  } else if (party === "fireworks") {
    life = 150;
    for (let b = 0; b < (preview ? 3 : 5); b++) {
      const cx = W * (.2 + Math.random() * .6), cy = H * (.18 + Math.random() * .3), delay = b * 14, col = cols[b % cols.length];
      for (let i = 0; i < 34; i++) { const a = i / 34 * Math.PI * 2, v = 2.2 + Math.random() * 2.6;
        P.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: .05, delay, dot: 2 + Math.random() * 1.5, c: col, e: i % 17 === 0 ? icon : null }); }
    }
  } else if (party === "rain") {
    life = 190;
    for (let i = 0; i < (preview ? 22 : 40); i++) P.push({ x: Math.random() * W, y: -30 - Math.random() * H * .6, vx: (Math.random() - .5) * .6, vy: 2 + Math.random() * 3,
      g: .06, r: (Math.random() - .5) * .6, vr: (Math.random() - .5) * .04, e: i % 4 === 3 ? emojis[1 + (i % 2)] : icon, size: 22 + Math.random() * 14 });
  }
  let t = 0; const run = lookParty.run = (lookParty.run || 0) + 1;   // a new celebration stops the one before
  (function step() {
    if (run !== lookParty.run) return;
    x.clearRect(0, 0, W, H); t++;
    for (const p of P) {
      if (p.delay && t < p.delay) continue;
      p.vy += p.g; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r = (p.r || 0) + (p.vr || 0);
      x.save(); x.translate(p.x, p.y); x.rotate(p.r || 0); x.globalAlpha = Math.max(0, 1 - t / life);
      if (p.e) { const s = p.size || 22; x.font = s + "px serif"; x.fillText(p.e, -s / 2, s / 3); }
      else if (p.dot) { x.fillStyle = p.c; x.beginPath(); x.arc(0, 0, p.dot, 0, 7); x.fill(); }
      else { x.fillStyle = p.c; x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 2); }
      x.restore();
    }
    if (t < life) requestAnimationFrame(step); else x.clearRect(0, 0, W, H);
  })();
}

// ---- the picker ----
const editableLooks = () => S.parent ? [...LK.KIDS.filter(w => allKids().some(k => k.id === w)), ...lkParents()] : S.lock ? [S.lock] : [];
function setLook(who, field, value) {
  const id = who + "." + field;
  S.lookDocs = { ...(S.lookDocs || {}), [id]: { value } };   // show it now; the shim syncs it
  S.db?.collection("looks").doc(id).set({ value }).catch?.(() => {});
}
function resetLook(who) {
  for (const f of LK.fields(who)) {
    const id = who + "." + f;
    S.lookDocs = { ...(S.lookDocs || {}), [id]: { value: LK.DEFAULTS[who][f] } };
    S.db?.collection("looks").doc(id).set({ value: LK.DEFAULTS[who][f] });
  }
}
function openLooks(who) {
  const list = editableLooks();
  if (!list.length) return;
  let cur = list.includes(who) ? who : list[0];
  const d = document.createElement("dialog"); d.id = "looks"; d.setAttribute("aria-labelledby", "lkT");
  document.body.append(d);
  const opt = (field, value, label, inner, extra = "") =>
    `<button type="button" class="lko ${extra}" data-f="${field}" data-v="${esc(value)}" aria-pressed="${lookOf(cur)[field] === value}" aria-label="${esc(label)}" title="${esc(label)}">${inner}</button>`;
  function preview(l) {
    if (LK.PARENTS.includes(cur))
      return `<div class="note lkpn" data-p="home" data-c="${cur}"><span class="ic" aria-hidden="true">${l.icon}</span><span class="txt"><b>אצל ${lkName(cur)}</b> · ככה זה מופיע ביומן</span></div>`;
    return `<div class="sheet kid lkpk" data-k="${cur}"><div class="kh" data-w="${l.world}">${worldDeco(l.world)}<span class="em" aria-hidden="true">${l.icon}</span><span class="who2"><b>${lkName(cur)}</b><span class="hi">ככה זה ייראה</span></span></div>
      <div class="prog" style="--p:66%"><i></i><span class="rider" aria-hidden="true">${l.icon}</span><span class="goal" aria-hidden="true">🏁</span></div></div>`;
  }
  function draw() {
    const l = lookOf(cur), kid = LK.KIDS.includes(cur);
    const sect = (title, body, id, cls = "") => `<section class="lks"><h3 id="${id}">${title}</h3><div class="lkg ${cls}" role="group" aria-labelledby="${id}">${body}</div></section>`;
    d.innerHTML = `<form method="dialog" class="lk">
      <div class="lkh"><h2 id="lkT">${S.parent ? "הסגנון של כולם" : "הסגנון שלי"}</h2><button class="ib" value="close" aria-label="סגירה"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      ${list.length > 1 ? `<div class="seg lkwho" role="group" aria-label="של מי">${list.map(w => `<button type="button" data-who="${w}" ${LK.KIDS.includes(w) ? `data-k="${w}"` : ""} aria-pressed="${w === cur}"><span aria-hidden="true">${lookOf(w).icon}</span>${lkName(w)}</button>`).join("")}</div>` : ""}
      <div class="lkp">${preview(l)}</div>
      ${sect("אייקון", LK.ICONS.map(i => opt("icon", i, i, i, "lki")).join(""), "lk-i")}
      ${sect("צבע", Object.entries(LK.COLORS).map(([k, c]) => opt("color", k, c.name, `<i style="--sw:${c.l};--swd:${c.d}"></i>`, "lkc")).join(""), "lk-c", "lkg4")}
      ${kid ? sect("רקע בכרטיס", Object.entries(LK.WORLDS).map(([k, n]) => opt("world", k, n, n)).join(""), "lk-w") : ""}
      ${kid ? sect("חגיגה כשכל שיעורי הבית בוצעו", Object.entries(LK.PARTIES).map(([k, n]) => opt("party", k, n, n)).join(""), "lk-p", "lkg2") + `<button type="button" class="lktry" data-try>▶ לנסות את החגיגה</button>` : ""}
      ${kid ? sect("צלילים", Object.entries(LK.SOUNDS).map(([k, n]) => opt("sound", k, n, n)).join(""), "lk-s") : ""}
      ${!kid ? sect("צלילים בעמוד ההורים", Object.entries(LK.SOUNDS).map(([k, n]) => `<button type="button" class="lko" data-f="sound" data-who="parents" data-v="${k}" aria-pressed="${lookOf("parents").sound === k}">${n}</button>`).join(""), "lk-ps") : ""}
      <p class="lkn">${S.parent ? (kid ? `${lkName(cur)} ${lkSelf(cur)[0]} לשנות את זה גם מהטלפון ${lkSelf(cur)[1]}.` : "משותף לכל המכשירים של ההורים.") : `נשמר בכל המכשירים שלך. רק ${lkSelf(cur)[2]} לשנות את זה.`}</p>
      <div class="lkf"><button type="button" class="lkr" data-reset>חזרה להתחלה</button><button class="btn pri" value="done">סיום</button></div>
    </form>`;
  }
  // After a choice: update the pressed states and the preview in place, so the sheet doesn't jump.
  function refresh() {
    const l = lookOf(cur);
    d.querySelectorAll("[data-f]").forEach(b => b.setAttribute("aria-pressed", lookOf(b.dataset.who || cur)[b.dataset.f] === b.dataset.v));
    d.querySelectorAll(".lkwho [data-who]").forEach(b => b.querySelector("span").textContent = lookOf(b.dataset.who).icon);
    const p = d.querySelector(".lkp"), html = preview(l);
    if (p.dataset.html !== html) { p.innerHTML = html; p.dataset.html = html; }
  }
  d.addEventListener("click", e => {
    const w = e.target.closest("[data-who]:not([data-f])");
    if (w) { cur = w.dataset.who; draw(); return; }
    const o = e.target.closest("[data-f]");
    if (o) {
      const who = o.dataset.who || cur, f = o.dataset.f, v = o.dataset.v;
      setLook(who, f, v);
      if (applyLooks()) render();
      refresh();
      if (f === "sound" ? v === "on" : soundOn()) { tone(660, 0, .08); tone(990, .05, .1); }
      return;
    }
    if (e.target.closest("[data-try]")) {
      // The sheet sits above the page's effects layer, so the preview plays on a layer inside it.
      let c = d.querySelector("canvas.lkfx");
      if (!c) { c = document.createElement("canvas"); c.className = "lkfx"; c.setAttribute("aria-hidden", "true"); d.append(c); }
      lookParty(cur, { preview: true, canvas: c }); if (soundOn()) fanfare(); return;
    }
    if (e.target.closest("[data-reset]")) { resetLook(cur); if (applyLooks()) render(); refresh(); }
  });
  d.addEventListener("close", () => d.remove());
  draw();
  d.showModal();
}

(() => {
  const css = document.createElement("style");
  css.textContent = `
#looks{border:0;padding:0;background:transparent;max-width:none;max-height:none;width:100%;height:100%;margin:0;direction:rtl}
#looks::backdrop{background:rgba(10,10,20,.45)}
#looks .lk{position:absolute;inset:auto 0 0;margin:0 auto;width:min(560px,100%);max-height:92dvh;overflow:auto;overscroll-behavior:contain;background:var(--bg);color:var(--hi);
  border-radius:20px 20px 0 0;padding:6px 16px 0;display:grid;gap:14px;box-shadow:0 -8px 32px rgba(0,0,0,.25);animation:lkup .3s var(--ease)}
@keyframes lkup{from{transform:translateY(40px);opacity:.4}}
@media (min-width:640px){#looks .lk{inset:50% 0 auto;transform:translateY(-50%);border-radius:20px;padding:6px 20px 0;animation:none}}
.lkh{display:flex;align-items:center;gap:8px;position:sticky;top:-6px;z-index:2;background:var(--bg);padding-top:10px}
.lkh h2{margin:0;font:700 23px var(--ui);margin-inline-end:auto}
.lkwho button{font-size:16px;height:46px}
.lkwho button span{font-size:20px}
.lkp .sheet{margin:0}.lkp .note{margin:0}
.lkp .prog{margin:20px 16px 14px}
.lks h3{margin:0 2px 8px;font:600 16px var(--ui);color:var(--mid)}
.lkg{display:flex;flex-wrap:wrap;gap:8px}
.lko{min-height:46px;padding:0 14px;border-radius:12px;background:var(--surface);border:1px solid var(--line);font-size:16px;font-weight:500;color:var(--hi);transition:transform .12s var(--ease),border-color .15s,background .15s}
.lko:active{transform:scale(.94)}
.lko[aria-pressed=true]{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent);background:var(--accent-soft);color:var(--accent)}
.lkg:has(.lki){display:grid;grid-template-columns:repeat(6,minmax(0,1fr))}
.lkg4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}.lkg2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.lkfx{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:5}
.lki{padding:0;height:52px;font-size:28px;line-height:1}
.lki[aria-pressed=true]{animation:lkpop .32s cubic-bezier(.34,1.56,.64,1)}
@keyframes lkpop{50%{transform:scale(1.15) rotate(-6deg)}}
.lkc{height:52px;padding:0;display:grid;place-items:center}
.lkc i{width:28px;height:28px;border-radius:50%;background:var(--sw);box-shadow:inset 0 0 0 2px rgba(255,255,255,.35)}
:root[data-theme=dark] .lkc i{background:var(--swd)}
.lkc[aria-pressed=true] i{box-shadow:0 0 0 3px var(--surface),0 0 0 5px var(--sw)}
:root[data-theme=dark] .lkc[aria-pressed=true] i{box-shadow:0 0 0 3px var(--surface),0 0 0 5px var(--swd)}
.lktry{min-height:46px;margin-top:8px;padding:0 14px;border-radius:12px;color:var(--accent);font-size:16px;font-weight:600}
.lktry:hover{background:var(--accent-soft)}
.lkn{margin:0;color:var(--lo);font-size:15px}
.lkf{display:flex;align-items:center;gap:8px;position:sticky;bottom:0;background:var(--bg);padding-block:8px calc(16px + env(safe-area-inset-bottom,0px))}
.lkf .btn{margin-inline-start:auto;min-width:120px}
.lkr{min-height:46px;padding:0 10px;border-radius:10px;color:var(--mid);font-size:15px}
.lkr:hover{background:var(--raised)}
.fish{position:absolute;top:var(--t,40%);left:-30px;font-size:var(--s,18px);opacity:0;animation:swim 11s linear var(--dl,0s) infinite}
@keyframes swim{0%{opacity:0;transform:translateX(0) scaleX(-1)}10%{opacity:.45}75%{opacity:.45}100%{opacity:0;transform:translateX(min(240px,40vw)) translateY(-6px) scaleX(-1)}}
.bub{width:var(--s,10px);height:var(--s,10px);border-radius:50%;border:1.5px solid color-mix(in srgb,var(--kc) 55%,transparent);background:color-mix(in srgb,var(--kc) 8%,transparent)}
.leaf{position:absolute;top:-16px;font-size:var(--s,12px);opacity:0;animation:fall var(--d,6s) ease-in-out var(--dl,0s) infinite}
@keyframes fall{0%{opacity:0;transform:translateY(0) rotate(0)}15%{opacity:.55}100%{opacity:0;transform:translateY(90px) translateX(var(--x,8px)) rotate(160deg)}}
.planet.bee{left:12%;top:18%;font-size:18px}
`;
  document.head.append(css);
})();
