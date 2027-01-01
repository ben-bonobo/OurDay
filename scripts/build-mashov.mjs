// Writes public/mashov.js: src/mashov.mts with its types stripped, for the phone version to load in a browser.
// Run after changing src/mashov.mts (a test fails until the two match): node scripts/build-mashov.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
const js = stripTypeScriptTypes(readFileSync("src/mashov.mts", "utf8"), { mode: "strip" });
writeFileSync("public/mashov.js", "// Generated from src/mashov.mts by scripts/build-mashov.mjs. Don't edit.\n" + js);
console.log("public/mashov.js written");
