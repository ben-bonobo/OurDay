// One-off, read-only probe for the teacher chat. Run by .github/workflows/mail-probe.yml.
// Actions logs are public, so this prints only counts, status codes, field names and Mashov's own
// public web-app code. Never names, addresses, message text or ids. It sends nothing, uploads nothing,
// and opens only conversations that are already read (opening an unread one would mark it read).
import { readFile } from "node:fs/promises";
import { Client, login } from "../src/mashov.mts";
import { open } from "../src/crypto.mts";

const env = (k: string) => (process.env[k] || "").trim();
const user = env("MASHOV_USER"), pass = env("MASHOV_PASS"), semel = Number(env("MASHOV_SEMEL") || 0);
const keys = (o: any) => o && typeof o === "object" ? Object.keys(o).sort().join(",") : typeof o;
const shape = (o: any): string => Array.isArray(o) ? `[${o.length}] ${keys(o[0])}` : keys(o);

// 1. Public: which mail endpoints Mashov's own web app calls (send, reply, upload).
async function webApp() {
  const base = "https://web.mashov.info/students/";
  const html = await fetch(base + "main").then(r => r.text());
  const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => new URL(m[1], base).href);
  const hits = new Set<string>(); const seen = new Set<string>(srcs); const queue = [...srcs];
  while (queue.length && seen.size < 400) {
    const src = queue.shift()!;
    const js = await fetch(src).then(r => r.ok ? r.text() : "").catch(() => "");
    for (const m of js.matchAll(/["'`](?:\.\/)?([\w-]+(?:\.[\w-]+)*\.js)["'`]/g)) {      // lazy-loaded chunks
      const u = new URL(m[1], src).href; if (!seen.has(u)) { seen.add(u); queue.push(u); }
    }
    for (const m of js.matchAll(/.{0,140}MashovApiUrl\}mail.{0,160}/g)) hits.add(m[0].replace(/\s+/g, " "));
    for (const re of [/replyMessage\(e\)\{.{0,1500}/g, /replyAllMessage\(e\)\{.{0,700}/g, /.{0,120}(?:folder:0|isNew:!1,isDeleted).{0,700}/g, /sendMail\(e\)\{.{0,2600}/g, /isMessageValid\(e\)\{.{0,500}/g, /.{0,250}(?:replyMessage|replyAll|onReply|createReply)\b.{0,600}/g, /.{0,200}saveDraft\(e\)\{.{0,900}/g,/.{0,500}"\/draft".{0,200}/g, /.{0,300}["'`]mail\/messages["'`].{0,300}/g, /.{0,300}onDraftMessage.{0,500}/g, /.{0,200}MashovApiUrl\}mail\/messages`.{0,300}/g])
      for (const m of js.matchAll(re)) hits.add(m[0].replace(/\s+/g, " "));
    for (const m of js.matchAll(/.{0,160}FormData.{0,200}/g)) if (/mail|attach|file/i.test(m[0])) hits.add(m[0].replace(/\s+/g, " "));
  }
  srcs.length = seen.size;
  console.log(`web app scripts: ${srcs.length}, mail-related snippets: ${hits.size}`);
  console.log("::group::Mashov web app mail code");
  for (const h of [...hits].slice(0, 400)) console.log(h);
  console.log("::endgroup::");
}

// 2. Authenticated, read-only: what this parent account can see.
async function account() {
  if (!user || !pass || !semel) { console.log("No Mashov login in this run."); return; }
  const sessPw = `ourday-session\n${user}\n${pass}`;
  let st: any = {};
  try { st = await open(JSON.parse(await readFile("state/session.enc", "utf8")), sessPw); } catch {}
  const now = new Date(); const year = now.getUTCMonth() + 1 >= 9 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  let s = st.cookies ? new Client(st.cookies, st.csrf) : null;
  const kid = st.kids?.[0]?.guid;
  if (s && kid && (await s.req("GET", `students/${kid}/timetable`)).status !== 200) s = null;
  let fresh = false;
  if (!s) { s = (await login({ semel, username: user, password: pass }, year, st.deviceUuid || crypto.randomUUID())).s; fresh = true; }
  console.log("session:", fresh ? "logged in fresh" : "reused the saved session");
  const get = async (p: string) => { const r = await s!.req("GET", p); let j: any = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };

  const rec = await get("mail/recipients");
  console.log("recipients:", rec.status, Array.isArray(rec.j) ? shape(rec.j) : "");
  if (Array.isArray(rec.j)) {
    const groups: Record<string, number> = {};
    for (const r of rec.j) { const g = String(r.displayName || "").split("/")[0] || "?"; groups[g] = (groups[g] || 0) + 1; }
    console.log("recipient groups (count each):", JSON.stringify(groups));
    console.log("with subject comment:", rec.j.filter((r: any) => r.comment).length, "· valueTypes:", [...new Set(rec.j.map((r: any) => r.valueType))].join(","), "· targetTypes:", [...new Set(rec.j.map((r: any) => r.targetType))].join(","));
  }
  for (const p of ["mail/counts", "mail/inbox/conversations?skip=0&take=1", "mail/outbox/conversations?skip=0&take=1", "mail/sent/conversations?skip=0&take=1", "mail/drafts/conversations?skip=0&take=1", "mail/settings", "user/details"]) {
    const r = await get(p); console.log(p.split("?")[0] + ":", r.status, shape(r.j));
  }
  const inbox = await get("mail/inbox/conversations?skip=0&take=30");
  const list: any[] = Array.isArray(inbox.j) ? inbox.j : [];
  console.log("inbox (30): read", list.filter(c => !c.isNew).length, "· with files", list.filter(c => c.hasAttachments).length, "· keys", shape(list));
  const pick = list.find(c => !c.isNew && c.hasAttachments) || list.find(c => !c.isNew);
  if (pick) {
    const full = (await get("mail/conversations/" + pick.conversationId)).j || {};
    const m = (full.messages || []).find((x: any) => (x.files || x.attachments || []).length) || (full.messages || [])[0] || {};
    console.log("conversation keys:", keys(full));
    console.log("message keys:", keys(m), "· preventReply:", !!full.preventReply);
    const f = (m.files || m.attachments || [])[0];
    if (f) {
      console.log("file keys:", keys(f));
      const name = encodeURIComponent(String(f.fileName || f.name || "file"));
      const fid = f.fileId ?? f.id;
      for (const p of [`mail/messages/${m.messageId}/files/${fid}/download/${name}`, `mail/messages/${m.messageId}/files/${fid}/${name}`]) {
        const r = await s.req("GET", p); console.log("download", p.includes("/download/") ? "…/download/name" : "…/name", r.status, r.headers.get("content-type") || "", r.headers.get("content-length") || "");
        await r.arrayBuffer().catch(() => {});
      }
    }
  }
  // Dec 25 run: a second login (same device id) left the first session working (200 / 200).
}

try { await webApp(); } catch (e) { console.log("web app read failed:", String((e as Error).message).slice(0, 120)); }
if (process.env.PROBE_ACCOUNT !== "0") try { await account(); } catch (e) { console.log("account probe failed:", String((e as Error).message).slice(0, 120)); }
