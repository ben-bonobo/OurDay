// Settings, messages and the family sheets open under the fixed top menu: not modal, no close button,
// and short button labels never break into two lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const panels = ["setDlg", "famDlg", "datesDlg", "gradesDlg"];

test("panels open without a modal, so the top menu stays in use", () => {
  for (const id of panels) assert.doesNotMatch(html, new RegExp(`#${id}"\\)\\.showModal\\(`), id);
  assert.match(html, /function openPanel\(d\)/);
  assert.match(html, /--hdr/);
});

test("no close button on the panels or the messages", () => {
  for (const id of panels) {
    const start = html.indexOf(`<dialog id="${id}"`), end = html.indexOf("</dialog>", start);
    assert.doesNotMatch(html.slice(start, end), /class="dx"|>סגירה</, id);
  }
  assert.doesNotMatch(html, /id="msgX"/);
});

test("short button labels stay on one line", () => {
  assert.match(html, /\.mini,\.ib,\.now,\.close,\.sec2,\.seg button,#pvX,\.dx\{white-space:nowrap\}/);
});

test("a child's view leaves out family-wide dates", () => {
  assert.match(html, /const focusKid = \(\)/);
  assert.match(html, /f \? all\.filter\(b => ownDate\(b, f\)\) : all/);
});

test("the first five messages show, the rest fold under הודעות נוספות", () => {
  assert.match(html, /const FIRST_MSGS = 5/);
  assert.match(html, /<span>הודעות נוספות<\/span>/);
  assert.match(html, /fresh\.slice\(0, FIRST_MSGS\)/);
});

test("teacher chat opens under the top menu, and the back button closes one layer at a time", () => {
  const chat = readFileSync(new URL("../public/chat.js", import.meta.url), "utf8");
  assert.match(chat, /#chat\{position:fixed;inset:var\(--hdr,0px\) 0 0 0;z-index:61;/);
  assert.doesNotMatch(chat, /chatDim/);
  assert.match(chat, /window\.odChatClose = close/);
  assert.match(html, /addEventListener\("popstate"/);
  assert.match(html, /function closePanels\(\)\{ panels\(\)\.forEach\(d => d\.open && d\.close\(\)\); window\.odChatClose\?\.\(\); \}/);
});
