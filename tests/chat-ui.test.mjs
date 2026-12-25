import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The chat sits on top of the main page, whose CSS uses short class names (.who is a full-screen overlay,
// .note, .day, .sk, .tx …). Every class the chat uses must carry its own oc- prefix so none of them can collide.
test('every chat class is prefixed so the page CSS can never restyle it', () => {
  const js = readFileSync('public/chat.js', 'utf8');
  const tokens = [...js.matchAll(/class="([^"$]*)/g)].flatMap(m => m[1].split(/\s+/)).filter(Boolean);
  const sheet = js.slice(js.indexOf('const css = `'), js.indexOf('`;', js.indexOf('const css = `')));
  const css = [...sheet.matchAll(/[^{}]+\{/g)].flatMap(m => [...m[0].matchAll(/\.([a-z][\w-]*)/gi)].map(x => x[1]));
  const bad = [...new Set([...tokens, ...css])].filter(c => !c.startsWith('oc-'));
  assert.deepEqual(bad, []);
  assert.ok(tokens.length > 20 && css.length > 20);
});
