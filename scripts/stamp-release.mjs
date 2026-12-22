import { createHash } from "node:crypto";
import { readFile, writeFile, readdir } from "node:fs/promises";

// Only code and artwork should trigger an app reload, never a nightly data change.
const root = new URL("../public/", import.meta.url);
const worker = new URL("sw.js", root);
const template = (await readFile(worker, "utf8")).replace(/^\/\/ release: [a-f0-9]+\n/, "");
const hash = createHash("sha256").update(template);
for (const file of (await readdir(root, { recursive: true })).sort()) {
  if (file === "sw.js" || !/\.(html|js|css|svg|png|webmanifest)$/.test(file)) continue;
  hash.update(file).update(await readFile(new URL(file, root)));
}
await writeFile(worker, "// release: " + hash.digest("hex") + "\n" + template);
