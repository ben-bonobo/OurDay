// Writes public/schools.json, the school picker's list for the phone sign-in: every school Mashov offers for this
// school year or the last one, as [[semel, name], ...]. Public data from Mashov's own sign-in page. On any problem it
// keeps the file that is already there. Run by the nightly job before publishing, and by hand to refresh the snapshot.
import { writeFileSync } from "node:fs";

export function shrink(list, year) {
  const seen = new Set(), out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const semel = Number(s?.semel);
    let name = String(s?.name ?? "").replace(/\s+/g, " ").trim();
    if (/^".+"$/.test(name)) name = name.slice(1, -1).trim();                       // "…" around the whole name
    else if (name[0] === '"' && name.split('"').length % 2 === 0) name = name.slice(1).trim();   // a lone opening quote
    if (!Number.isInteger(semel) || semel <= 0 || !name || seen.has(semel)) continue;
    const years = Array.isArray(s.years) ? s.years.map(Number) : [];
    if (years.length && !years.some(y => y >= year - 1)) continue;
    seen.add(semel); out.push([semel, name.slice(0, 120)]);
  }
  const old = n => /^עד תשפ/.test(n) ? 1 : 0;   // "until 5785…": closing or closed, listed last
  return out.sort((a, b) => old(a[1]) - old(b[1]) || a[1].localeCompare(b[1], "he"));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const now = new Date(), year = now.getUTCMonth() + 1 >= 9 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  try {
    const r = await fetch("https://web.mashov.info/api/schools", { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const out = shrink(await r.json(), year);
    if (out.length < 300) throw new Error("only " + out.length + " schools");
    writeFileSync(new URL("../public/schools.json", import.meta.url), JSON.stringify(out) + "\n");
    console.log(`School list: ${out.length} schools.`);
  } catch (e) { console.log("School list not refreshed, keeping the old one:", e.message); }
}
