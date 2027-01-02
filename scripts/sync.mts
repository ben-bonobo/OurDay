// Nightly OurDay sync for GitHub Actions. Reads the Mashov login and the dashboard password from
// environment variables (repo secrets), never prints them, and writes only encrypted files:
//   public/data/ourday.enc  dashboard data, unlocked in the browser with the dashboard password
//   state/session.enc       Mashov session (cookies, device id), locked with the Mashov login
//   state/homework.enc      copy of the homework ticks, locked with the dashboard password
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, appendFile, rm } from "node:fs/promises";
import { runSync, type Creds } from "../src/mashov.mts";
import { seal, open, type Box } from "../src/crypto.mts";
import { createKeys, readBirthdays } from "../src/birthdays.mts";
import { sealFamily, rotateInvites, familyChannel } from "../src/family.mts";
import { importDates } from "../src/dates.mts";
import { backupTicks, readBackup, sealBackup, backupChanged, type Backup } from "../src/homework.mts";
import "../public/looks.js";
import "../public/school.js";
const Looks = (globalThis as any).OurDayLooks, School = (globalThis as any).OurDaySchool;

const BUNDLE = "public/data/ourday.enc", SESSION = "state/session.enc", TICKS = "state/homework.enc", TICKS_URL = "state/ticks-url.txt", CHAT_URL = "state/chat-url.txt", SEED = "scripts/seed.json"; // optional, never committed
const env = (k: string) => (process.env[k] || "").trim();
const readJson = async (p: string) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; } };
const save = async (p: string, box: Box) => { await mkdir(p.slice(0, p.lastIndexOf("/")), { recursive: true }); await writeFile(p, JSON.stringify(box) + "\n"); };

const dashPw = env("DASH_PASSWORD");
if (!dashPw) { console.log("Stopped: the DASH_PASSWORD secret is not set."); process.exit(1); }
const user = env("MASHOV_USER"), pass = env("MASHOV_PASS"), semel = Number(env("MASHOV_SEMEL") || 0);
const creds: Creds | null = user && pass && semel ? { semel, username: user, password: pass } : null;
const sessPw = creds ? `ourday-session\n${creds.username}\n${creds.password}` : "";

type Bundle = { v: 1; docs: Record<string, any>; collections: Record<string, Record<string, any>>; meta: Record<string, any> };
let bundle: Bundle | null = null, salt: string | undefined;
const oldBox: Box | null = await readJson(BUNDLE);
if (oldBox) {
  try {
    bundle = await open(oldBox, dashPw);
    // Retire legacy family QR keys on migration.
    salt = bundle?.meta?.invites ? oldBox.salt : undefined;
  }
  catch { console.log("The dashboard password changed, so the saved check-offs could not be read. Starting fresh."); }
}
if (!bundle) {
  const seed = await readJson(SEED);
  bundle = { v: 1, docs: { ...(seed?.docs || {}) }, collections: { done: {}, inboxRead: {}, ...(seed?.collections || {}) }, meta: {} };
  if (seed) console.log("Started from the seed file.");
}

let session = {};
const sessBox: Box | null = creds ? await readJson(SESSION) : null;
if (sessBox) { try { session = await open(sessBox, sessPw); } catch { /* login changed: log in fresh */ } }

// Family settings (names → ids, boy/girl wording, default looks, custody, pickup) from family.json. Without it the
// children are kid1, kid2… and there are no custody days or pickup line. It holds first names only, no school data.
const family = School.familyOf(await readJson("family.json"));
const prevLooks = bundle.docs["snap/current"]?.looks;
const out = await runSync({ creds, snap: bundle.docs["snap/current"] ?? null, inbox: bundle.docs["inbox/current"] ?? null, session, kidId: (name: string, i: number) => School.kidId(name, i, family) });
if (out.snap) bundle.docs["snap/current"] = out.snap;
if (out.inbox) bundle.docs["inbox/current"] = out.inbox;
const keyFile = "state/family-key.json";
const keys = await readJson(keyFile);
const dates = await readFile("state/birthdays.enc", "utf8").catch(e => {
  if (e.code !== "ENOENT") throw e;
  return "";
});
if (!keys && !dates) {
  await mkdir("state", { recursive: true });
  await writeFile(keyFile, JSON.stringify(await createKeys(dashPw)) + "\n");
} else if (dates && bundle.docs["snap/current"]) {
  try {
    bundle.docs["snap/current"].birthdays = await readBirthdays(keys, dashPw, dates);
  } catch {
    console.warn("::warning::Family dates could not be opened. Check the encrypted file and dashboard password.");
  }
}
// Custody days: on when family.json has "custody". Its anchor (a Friday whose weekend is with Dad) can be moved with the
// CUSTODY_ANCHOR repo variable. Shared with every device, kids' phones too.
const anchor = env("CUSTODY_ANCHOR"), snapNow = bundle.docs["snap/current"];
if (snapNow) {
  const anchorOk = /^\d{4}-\d{2}-\d{2}$/.test(anchor) && new Date(anchor + "T12:00:00Z").getUTCDay() === 5;
  if (anchor && !anchorOk) console.warn("::warning::CUSTODY_ANCHOR must be a Friday as YYYY-MM-DD.");
  if (family.custody) snapNow.custody = { anchor: anchorOk ? anchor : family.custody.anchor }; else delete snapNow.custody;
  // Boy/girl wording per child, default looks and who collects whom: the page reads them from the data.
  for (const k of snapNow.kids ?? []) { const f = family.kids.find((x: any) => x.id === k.id); if (f?.gender) k.g = f.gender; else delete k.g; }
  // Each child's starting look, settled here (family.json, else by place) so a child's phone starts like the parent page.
  Looks.configure(snapNow.kids ?? [], { kids: family.kids });
  const start = (id: string) => { const { icon, color, world } = Looks.DEFAULTS[id]; return { icon, color, world }; };
  snapNow.family = { kids: Looks.KIDS.map((id: string) => ({ id, look: start(id) })), ...(family.pickup ? { pickup: family.pickup } : {}) };
} else Looks.configure([], null);
// One home-screen app per child (manifest-<id>.webmanifest, opening that child's page), made from the parent one.
// Written into public/ for this run's Pages upload only; not committed.
const baseManifest = await readJson("public/manifest.webmanifest");
if (baseManifest) for (const k of snapNow?.kids ?? []) {
  if (!/^[a-z][a-z0-9]{0,15}$/.test(k.id)) continue;
  const first = String(k.name || "").split(" ")[0] || k.id;
  await writeFile(`public/manifest-${k.id}.webmanifest`, JSON.stringify({ ...baseManifest, name: `OurDay · ${first}`, short_name: first, start_url: `./#${k.id}`, id: `./?app=${k.id}` }, null, 1) + "\n");
}
// Homework ticks live on the ticks Worker (worker/ticks.mjs, deployed by .github/workflows/worker.yml, which
// writes its address to state/ticks-url.txt). The address travels inside the encrypted data to every device.
const ticksUrl = (env("TICKS_URL") || (await readFile(TICKS_URL, "utf8").catch(() => "")).trim());
if (/^https:\/\/[^\s]+$/.test(ticksUrl)) bundle.meta.tasksUrl = ticksUrl; else delete bundle.meta.tasksUrl;
// Teacher chat Worker (worker/chat.mjs, deployed by .github/workflows/chat-worker.yml): parent devices only.
const chatUrl = (env("CHAT_URL") || (await readFile(CHAT_URL, "utf8").catch(() => "")).trim());
if (/^https:\/\/[^\s]+$/.test(chatUrl)) bundle.meta.chatUrl = chatUrl; else delete bundle.meta.chatUrl;
// Fold every child's live channel into the git copy, and put back ticks the service lost.
// Uses the access already published on Pages (this run's new links go live only after the deploy).
let lookStates: Backup["kids"] | null = null, familyState: Backup["kids"][string] | null = null;
if (!bundle.meta.tasksUrl) console.log("Homework ticks: no ticks service yet (see docs/setup.md#homework-ticks)");
else {
  const box: Box | null = await readJson(TICKS);
  let stored: Backup | null = null;
  try { stored = await readBackup(box, dashPw); }
  catch { console.warn("::warning::The saved homework ticks could not be opened (dashboard password changed?). Keeping the file as it is."); }
  if (stored) {
    const kids = bundle.docs["snap/current"]?.kids ?? [];
    const messages: any[] = bundle.docs["inbox/current"]?.messages ?? [];
    // The inbox channel also keeps "cal:<event id>" marks for dates added to Google Calendar; those never expire.
    const valid = (kid: string, id: string) => kid === "inbox" ? id.startsWith("cal:") || messages.some(m => m.key === id)
      : kid === "family" ? /^(setup|cycle|p[1-4])$/.test(id) || School.isDateId(id)
      : kid.startsWith("look-") ? Looks.validId(kid, id)
      : !!kids.find((k: any) => k.id === kid)?.dated?.some((t: any) => t.kind === "hw" && t.key === id);
    const owner = (env("GITHUB_REPOSITORY_OWNER") || "ben-bonobo").toLowerCase();
    // Personal looks ride the same Worker and the same git copy, as "look-<child id>" and "look-parents".
    const lookChannels = Object.fromEntries(Object.entries(bundle.meta.looks ?? {}).map(([who, a]) => [who === "parents" ? "look-parents" : "look-" + who, a]));
    // Family settings (family setup, family dates): parents only. Dates still in the old state/birthdays.enc move
    // into this channel once, so the parents edit them in ⚙; the old file is then removed.
    const familyAccess = familyChannel(bundle.meta);
    let seeded = stored, moved = 0;
    if (dates && keys) {
      try {
        const list = await readBirthdays(keys, dashPw, dates);
        seeded = { ...stored, kids: { ...stored.kids, family: importDates(stored.kids.family ?? {}, list) } };
        moved = list.length;
      } catch { /* warned above */ }
    }
    const { backup, results, reasons } = await backupTicks({ backup: seeded, tasks: { ...bundle.meta.tasks, ...(bundle.meta.inbox ? { inbox: bundle.meta.inbox } : {}), ...lookChannels, family: familyAccess }, valid, url: bundle.meta.tasksUrl, origin: `https://${owner}.github.io` });
    if (!box || backupChanged(stored, backup)) await save(TICKS, await sealBackup(backup, dashPw));
    if (moved) { await rm("state/birthdays.enc", { force: true }); console.log(`Family dates: moved ${moved} into the settings menu`); }
    lookStates = backup.kids;
    familyState = backup.kids.family ?? null;
    // Only a word per child, never the ticks themselves (Actions logs are public).
    console.log("Homework ticks: " + (Object.entries(results).map(([k, v]) => k + " " + v).join(", ") || "no child links yet"));
    if (Object.values(results).includes("error")) console.warn("::warning::Could not read homework ticks from the ticks Worker for: " + Object.keys(reasons).map(k => `${k} (${reasons[k]})`).join(", "));
  }
}
// Family settings chosen in ⚙ (kept in homework.enc and the family channel) override family.json and the old dates file,
// so every device, a child's phone too, shows the same family setup and dates.
if (familyState && bundle.docs["snap/current"]) {
  const snapF = bundle.docs["snap/current"], col = Object.fromEntries(Object.entries(familyState).filter(([, e]) => e.done && typeof e.value === "string").map(([id, e]) => [id, { value: e.value }]));
  // Parents and custody: once any parent was saved in ⚙ (or the older family setup), the menu decides.
  if (Object.keys(col).some(id => /^p[1-4]$/.test(id) || id === "setup")) {
    const P = School.parentsOf(col, null);
    snapF.parents = P.list.map(({ name, mask }: any) => ({ name, mask }));
    if (P.cycle) snapF.cycle = P.cycle; else delete snapF.cycle;
    delete snapF.custody; delete snapF.homes;
  }
  if (Object.keys(familyState).some(id => School.isDateId(id))) {       // once any date was saved in ⚙, the menu decides
    const list = School.familyDates(col);
    if (list.length) snapF.birthdays = list.map(({ name, date, kind }: any) => ({ name, date, ...(kind ? { kind } : {}) }));
    else delete snapF.birthdays;
  }
}
// Copy everyone's look into the data, so a new device (and a child's phone, for the parents' icons) starts with it.
if (bundle.docs["snap/current"]) {
  const looks = lookStates ? Object.assign({}, ...Object.entries(lookStates).filter(([c]) => c.startsWith("look-")).map(([c, s]) => Looks.group(s, c))) : prevLooks;
  if (looks && Object.keys(looks).length) bundle.docs["snap/current"].looks = looks; else delete bundle.docs["snap/current"].looks;
}
// Manual run with "rotate_link": issue a new link for that child, so the old one stops opening.
const rotated = rotateInvites(bundle.meta, env("ROTATE_LINK"));
if (rotated.length) console.log("New link for: " + rotated.join(", "));
const at = new Date().toISOString();
bundle.meta = { ...bundle.meta, configured: !!creds, lastResult: { ...out.result, at } };

await save(BUNDLE, await sealFamily(bundle, dashPw, salt));
// Only publish token digests. The per-child credentials remain in the encrypted boxes.
const accessList = [...Object.values(bundle.meta.tasks as Record<string,{token:string}>), ...(bundle.meta.inbox ? [bundle.meta.inbox] : []),
  ...Object.values((bundle.meta.looks ?? {}) as Record<string,{token:string}>), ...(bundle.meta.family ? [bundle.meta.family] : [])]
  .map(a => createHash("sha256").update(a.token).digest("hex"));
await writeFile("public/data/task-access.json", JSON.stringify(accessList));
await writeFile("public/data/chat-access.json", JSON.stringify(bundle.meta.chat ? [createHash("sha256").update(bundle.meta.chat.token).digest("hex")] : []));
if (out.session && creds) await save(SESSION, await seal(out.session, sessPw));

const r = out.result as Record<string, unknown>;
const why = r.ok ? null : !creds ? "login details missing" : String(r.note ?? r.status).slice(0, 120);
// Only yes/no for each setting, never the values.
console.log(JSON.stringify({ ok: r.ok ?? r.status === "ok", status: r.status ?? null, why, relogin: !!r.relogin, device: r.device ?? null, have: { MASHOV_USER: !!user, MASHOV_PASS: !!pass, MASHOV_SEMEL: !!semel }, at }));
// Tell the workflow how Mashov went, so a rejected login or a Mashov outage raises the failure alert
// even though this step itself succeeds (it still saves the last good data). Only a short status word.
const mashov = !creds ? "missing-login" : r.ok ? "ok" : String(r.status || "error").replace(/[^a-z-]/g, "") || "error";
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `mashov=${mashov}\n`);
