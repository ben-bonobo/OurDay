// Personal looks: each family member's icon, colour, header world, celebration and sounds.
// Pure helpers shared by the page (window.OurDayLooks), the sync job and the tests. No DOM, no storage.
// Values come from encrypted per-person channels; anything not in the catalog is ignored, so a bad or
// old value can never reach the page as markup.
(function (root) {
  const ICONS = ["🚀","🐱","🦊","🐼","🦄","🐶","🐸","🦖","🐙","🦁","🐧","🐝","🦋","⚽","🎨","🎮","🎸","📚","🌈","⭐","🤖","🏠","☕","🌻"];
  // Each colour: light text/fill, light tint, dark text/fill, dark tint. Text values keep 4.5:1 on the card.
  const COLORS = {
    blue:   { name: "כחול",  l: "#3446D4", ls: "#EEF1FF", d: "#8C9BFF", ds: "rgba(110,125,255,.14)" },
    pink:   { name: "ורוד",  l: "#B0287A", ls: "#FFF0F7", d: "#FF7EC4", ds: "rgba(255,110,190,.13)" },
    purple: { name: "סגול",  l: "#5B45C2", ls: "#F1ECFF", d: "#A891FF", ds: "rgba(139,118,224,.15)" },
    green:  { name: "ירוק",  l: "#1F7A43", ls: "#EAF6EC", d: "#4FD07F", ds: "rgba(63,185,80,.13)" },
    orange: { name: "כתום",  l: "#B04E0A", ls: "#FFF1E6", d: "#FF9F5A", ds: "rgba(255,140,60,.13)" },
    teal:   { name: "טורקיז", l: "#0B7480", ls: "#E6F6F7", d: "#3DD3DC", ds: "rgba(40,200,210,.13)" },
    red:    { name: "אדום",  l: "#C0283A", ls: "#FFEEF0", d: "#FF7A86", ds: "rgba(255,100,115,.13)" },
    gray:   { name: "אפור",  l: "#55555F", ls: "#EFEFF3", d: "#A1A1AA", ds: "rgba(161,161,170,.12)" },
  };
  const WORLDS = { space: "חלל", paws: "חתולים", ocean: "ים", garden: "גינה", none: "בלי" };
  const PARTIES = { confetti: "קונפטי", fireworks: "זיקוקים", rain: "גשם אייקונים", calm: "רגוע" };
  const SOUNDS = { on: "עם צלילים", off: "בשקט" };

  // The children come from the data (configure). Each gets a starting look from family.json, else one from this
  // list by its place, so two children never start alike.
  const KIDS = [], PARENTS = ["dad", "mom"];
  const STARTS = [
    { icon: "🚀", color: "blue",   world: "space" }, { icon: "🐱", color: "pink",  world: "paws" },
    { icon: "🦊", color: "orange", world: "garden" }, { icon: "🐼", color: "teal",  world: "ocean" },
    { icon: "🦄", color: "purple", world: "space" }, { icon: "🐶", color: "green", world: "paws" },
  ];
  const DEFAULTS = {
    dad:     { icon: "🏠", color: "purple" },
    mom:     { icon: "🏠", color: "gray" },
    parents: { sound: "on" },   // sounds on the parent page (all parent devices)
  };
  const CHOICES = { icon: ICONS, color: Object.keys(COLORS), world: Object.keys(WORLDS), party: Object.keys(PARTIES), sound: Object.keys(SOUNDS) };
  const fields = who => Object.keys(DEFAULTS[who] || {});
  const ok = (field, value) => typeof value === "string" && (CHOICES[field] || []).includes(value);

  const KID_ID = /^[a-z][a-z0-9]{0,15}$/, NOT_KIDS = [...PARENTS, "parents", "both", "kid"];
  // kids: [{ id }] in page order (snap.kids); family: snap.family ({ kids: [{ id, look }] }). Safe to call again.
  function configure(kids, family) {
    for (const id of KIDS) delete DEFAULTS[id];
    KIDS.length = 0;
    (kids || []).map(k => k && k.id).filter(id => typeof id === "string" && KID_ID.test(id) && !NOT_KIDS.includes(id)).forEach((id, i) => {
      if (KIDS.includes(id)) return;
      KIDS.push(id);
      const start = { ...STARTS[i % STARTS.length], party: "confetti", sound: "on" };
      const look = (family?.kids || []).find(k => k && k.id === id)?.look || {};
      for (const f of ["icon", "color", "world", "party", "sound"]) if (ok(f, look[f])) start[f] = look[f];
      DEFAULTS[id] = start;
    });
    return KIDS;
  }

  // Later layers win; anything outside the catalog is dropped.
  function resolve(who, ...layers) {
    const out = { ...(DEFAULTS[who] || {}) };
    for (const layer of layers) for (const f of fields(who)) if (layer && ok(f, layer[f])) out[f] = layer[f];
    return out;
  }

  // Channels: one per child ("look-gil": ids "icon", "color"...), one for both parents ("look-parents": ids "dad.icon"...).
  // On the page every value is a doc id "<who>.<field>" in the "looks" collection.
  const channelOf = who => KIDS.includes(who) ? "look-" + who : "look-parents";
  function channelIds(channel) {
    if (channel === "look-parents") return [...PARENTS.flatMap(p => fields(p).map(f => p + "." + f)), "parents.sound"];
    const kid = channel.replace(/^look-/, "");
    return KIDS.includes(kid) ? fields(kid) : [];
  }
  const validId = (channel, id) => channelIds(channel).includes(id);
  const toDoc = (channel, id) => channel === "look-parents" ? id : channel.replace(/^look-/, "") + "." + id;
  function fromDoc(channel, docId) {
    const id = channel === "look-parents" ? docId : docId.startsWith(channel.replace(/^look-/, "") + ".") ? docId.slice(channel.length - 4) : null;
    return id && validId(channel, id) ? id : null;
  }
  // {docId: {value}} (page collection) or {id: {done, value}} (channel state) -> {who: {field: value}}
  function group(entries, channel) {
    const out = {};
    for (const [key, e] of Object.entries(entries || {})) {
      if (!e || e.done === false || typeof e.value !== "string") continue;
      const doc = channel ? (validId(channel, key) ? toDoc(channel, key) : null) : key;
      const m = /^([a-z][a-z0-9]{0,15})\.(\w+)$/.exec(doc || "");
      if (m && (KIDS.includes(m[1]) || PARENTS.includes(m[1]) || m[1] === "parents") && ok(m[2], e.value) && fields(m[1]).includes(m[2])) (out[m[1]] ||= {})[m[2]] = e.value;
    }
    return out;
  }

  // CSS custom properties for the chosen colours (--<id>, --<id>-soft; --dad, --mom), and each child's card colours.
  function css(looks) {
    const light = [], dark = [];
    for (const who of [...KIDS, ...PARENTS]) {
      const c = COLORS[resolve(who, looks?.[who]).color];
      light.push(`--${who}:${c.l};--${who}-soft:${c.ls}`);
      dark.push(`--${who}:${c.d};--${who}-soft:${c.ds}`);
    }
    // html:root outranks the page's own :root defaults, wherever the page's styles sit.
    const cards = KIDS.map(k => `html [data-k="${k}"]{--kc:var(--${k});--ks:var(--${k}-soft)}`).join("");
    return `html:root{${light.join(";")}}html:root[data-theme="dark"]{${dark.join(";")}}${cards}`;
  }

  root.OurDayLooks = { ICONS, COLORS, WORLDS, PARTIES, SOUNDS, KIDS, PARENTS, DEFAULTS, STARTS, configure, fields, ok, resolve,
    channelOf, channelIds, validId, toDoc, fromDoc, group, css };
})(typeof window !== "undefined" ? window : globalThis);
