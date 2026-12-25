// Dev-only: renders the parent chat with fake data and prints PNGs as base64 (made-up names only).
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
const page0 = readFileSync("public/index.html", "utf8");
const vars = [...page0.matchAll(/:root(\[data-theme="dark"\])?\{[^}]+\}/g)].map(m => m[0]).join("\n");
const chat = readFileSync("public/chat.js", "utf8");
const T = (d, h) => `2026-12-${d}T${h}:00`;
const data = {
  threads: { threads: [
    { cid: "c1", subject: "סיור בגן הלאומי מחר", at: T(25, "09:58"), unread: true, files: true, from: "נועה לוי" },
    { cid: "c2", subject: "המבחן נדחה ליום שלישי", at: T(24, "16:20"), unread: true, files: false, from: "אבי שרון" },
    { cid: "c3", subject: "תודה על ההצגה", at: T(24, "12:05"), unread: false, files: false, from: "רותי בן דוד", mine: true },
    { cid: "c4", subject: "דף עבודה לחזרה", at: T(22, "18:40"), unread: false, files: true, from: "דנה מזרחי" },
    { cid: "c5", subject: "הודעה לכל השכבה: טיול שנתי", at: T(21, "08:00"), unread: false, files: true, from: "מזכירות", noReply: true }], more: true },
  thread: { cid: "c1", subject: "סיור בגן הלאומי מחר", canReply: true, messages: [
    { mid: "m1", at: T(25, "08:12"), from: "נועה לוי", mine: false, text: "שלום, מחר יוצאים לסיור בגן הלאומי.\nנא לוודא שמביאים כובע, מים ואישור חתום.", files: [{ fid: "f1", name: "אישור יציאה.pdf" }] },
    { mid: "m2", at: T(25, "09:41"), from: "בן", mine: true, text: "תודה, הוא יביא. מצרף את האישור החתום.", files: [{ fid: "f2", name: "אישור חתום.jpg" }] },
    { mid: "m3", at: T(25, "09:58"), from: "נועה לוי", mine: false, text: "מעולה, קיבלתי. תודה!", files: [] }] },
  teachers: { teachers: [["נועה לוי", "מחנכת"], ["אבי שרון", "מתמטיקה"], ["דנה מזרחי", "אנגלית"], ["רותי בן דוד", "מחנכת"], ["יוסי כהן", "מדעים"], ["מיכל אברהם", "חינוך גופני"], ["שירה גולן", ""]].map(([name, subject], i) => ({ id: "t" + i, name, subject })) },
};
const html = theme => `<!doctype html><html lang="he" dir="rtl" ${theme ? 'data-theme="dark"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${vars}
body{margin:0;background:var(--bg);color:var(--hi);font:400 19px/1.5 var(--ui);direction:rtl}#pane-msg{padding:16px}</style></head>
<body><section id="pane-msg"><div style="height:200px"></div></section><script>
window.odChat={url:"https://chat.test/",token:"0".repeat(64)};const D=${JSON.stringify(data)};
const real=window.fetch;window.fetch=async(u,i)=>{if(!String(u).startsWith("https://chat.test"))return real(u,i);const b=JSON.parse(i.body);return new Response(JSON.stringify(D[b.op]),{headers:{"content-type":"application/json"}})};
</script><script>${chat}</script></body></html>`;
const b = await chromium.launch();
const shots = [];
for (const dark of [true, false]) {
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await p.setContent(html(dark)); await p.waitForTimeout(300);
  shots.push(["entry" + (dark ? "-dark" : ""), await p.screenshot()]);
  await p.click("#chatEntry"); await p.waitForTimeout(700);
  shots.push(["list" + (dark ? "-dark" : ""), await p.screenshot()]);
  await p.click('[data-cid="c1"]'); await p.waitForTimeout(500);
  await p.fill("[data-text]", "בטח, נתראה בשמונה."); await p.setInputFiles("[data-file]", { name: "תעודת מחלה.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(92000) });
  await p.waitForTimeout(300);
  shots.push(["thread" + (dark ? "-dark" : ""), await p.screenshot()]);
  if (dark) {
    await p.click("[data-back]"); await p.waitForTimeout(300); await p.click("[data-new]"); await p.waitForTimeout(500);
    shots.push(["new-dark", await p.screenshot()]);
    await p.click('[data-to="t0"]'); await p.waitForTimeout(300); await p.fill("[data-text]", "שלום נועה, רציתי לשאול לגבי הסיור."); await p.click("[data-send]"); await p.waitForTimeout(300);
    shots.push(["compose-undo-dark", await p.screenshot()]);
  }
  const w360 = await b.newPage({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2 });
  if (dark) { await w360.setContent(html(true)); await w360.waitForTimeout(200); await w360.click("#chatEntry"); await w360.waitForTimeout(600); await w360.click('[data-cid="c1"]'); await w360.waitForTimeout(400);
    const sw = await w360.evaluate(() => document.documentElement.scrollWidth); console.log("scrollWidth@360", sw); shots.push(["thread-360-dark", await w360.screenshot()]); }
}
await b.close();
for (const [n, png] of shots) console.log(`SHOT ${n} ${png.toString("base64")}`);
