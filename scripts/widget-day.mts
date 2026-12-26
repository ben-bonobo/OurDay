// Writes the Home screen widget's day file to the private repo, after the sync. Never fails the sync, and prints
// nothing about the kids: Actions logs are public.
//   WIDGET_GITHUB_TOKEN  fine-grained token for the private repo only (Contents: read and write); without it, does nothing.
import { readFile } from "node:fs/promises";
import { open } from "../src/crypto.mts";
import { readBackup } from "../src/homework.mts";
import { buildWidgetDay, publishDay } from "../src/widget.mts";

const env = (k: string) => (process.env[k] || "").trim();
const token = env("WIDGET_GITHUB_TOKEN"), pw = env("DASH_PASSWORD");
if (!token || !pw) { console.log("Widget not set up (WIDGET_GITHUB_TOKEN secret). Nothing written."); process.exit(0); }
const json = async (p: string) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; } };
try {
  const box = await json("public/data/ourday.enc");
  if (!box) throw new Error("no data yet");
  const snap = (await open(box, pw)).docs["snap/current"];
  const ticks = await readBackup(await json("state/homework.enc"), pw).then(b => b.kids, () => ({}));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const day = buildWidgetDay(snap, ticks as any, today);
  if (!day) throw new Error("no timetable yet");
  await publishDay(day, { token, repo: env("WIDGET_REPO") || "ben-bonobo/ourday-widget" });
  console.log("Widget day file written.");
} catch (e) {
  const why = String((e as Error)?.message || "error").replace(/[^a-z0-9 .-]/gi, "").slice(0, 60);
  console.log("::warning::The widget's day file was not written: " + why);
}
