// Evening digest for GitHub Actions: opens the encrypted dashboard data with DASH_PASSWORD and sends a short note
// about the next school day to the parent by Telegram. Prints nothing about the kids: Actions logs are public.
//   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID  repo secrets; without both, the run does nothing.
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { open, type Box } from "../src/crypto.mts";

const env = (k: string) => (process.env[k] || "").trim();
const token = env("TELEGRAM_BOT_TOKEN"), chat = env("TELEGRAM_CHAT_ID"), pw = env("DASH_PASSWORD");
if (!token || !chat) { console.log("Digest not set up (TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID secrets). Nothing sent."); process.exit(0); }
if (!pw) { console.log("Stopped: the DASH_PASSWORD secret is not set."); process.exit(1); }

const ctx: any = { TextEncoder, Date, encodeURIComponent };
runInNewContext(await readFile("public/school.js", "utf8"), ctx);
const box: Box = JSON.parse(await readFile("public/data/ourday.enc", "utf8"));
const bundle = await open(box, pw);
const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" })
  .formatToParts(new Date()).map(x => [x.type, x.value]));
const text = ctx.OurDaySchool.buildDigest(bundle.docs["snap/current"], `${p.year}-${p.month}-${p.day}`);
if (!text) { console.log("No school day tomorrow. Nothing sent."); process.exit(0); }

const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
  method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20000),
  body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
});
if (!r.ok) { console.log(`Telegram refused the message (${r.status}).`); process.exit(1); }
console.log("Digest sent.");
