// node --test crates/dirt-ui/tests/js/longpress.test.mjs
//
// dirt-ui's script (src/js/dirt-ui.js) in a real headless Edge or Chrome:
// on Android a long press in a text field keeps the web view's own menu,
// which there is Android's bar of Cut, Copy, Paste and Select all. Skipped
// where neither browser is installed.
//
// A release build's page has a listener of Dioxus's on the document, put
// there before any other script, that cancels every `contextmenu`: on a
// desktop that is the browser's menu. An Android web view asks with the
// same event before it shows its bar, so in 0.1.0 a word pressed long had
// no Cut, Copy or Paste. A development build has no such listener, which
// is why it was only ever seen in a release.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findBrowser, launchHeadless } from '../../../../tools/motion/lib/targets.mjs';

let browserFound = true;
try { findBrowser(); } catch { browserFound = false; }

const SCRIPT = fs.readFileSync(new URL('../../src/js/dirt-ui.js', import.meta.url), 'utf8');
const TOKENS = {
  springs: Object.fromEntries(['snap', 'glide', 'pop'].map(name => [name, { linear: 'ease-out', fallback: 'ease-out', ms: 480 }])),
  standard: 'ease', enter: 'ease-out', exit: 'ease-in', reducedMs: 120,
};
// As dioxus-desktop's INITIALIZATION_SCRIPT has it.
const DIOXUS = `document.addEventListener('contextmenu', function (e) { e.preventDefault(); }, false);`;
const BODY = `<div class="dui-root">
  <textarea id="note">hello dog world</textarea>
  <input id="find" type="search" value="dog">
  <button id="icon" data-tip="Archive">A</button>
  <p id="words">not a field</p>
  <div data-dui-modal="preview"><textarea id="in-preview">text</textarea></div>
</div>`;

// Whether the web view may show its own menu for a long press on each.
const allowed = `Object.fromEntries(['note', 'find', 'icon', 'words', 'in-preview'].map(id =>
  [id, document.getElementById(id).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))]))`;

for (const [platform, fields] of [['android', true], ['desktop', false]]) {
  test(`${platform}: a field ${fields ? 'keeps' : 'does not keep'} the web view's own menu in a release build`, { skip: !browserFound && 'no Edge or Chrome here' }, async () => {
    const browser = await launchHeadless({ width: 500, height: 700 });
    try {
      const { cdp } = browser;
      await browser.goto('about:blank');
      await cdp.evaluate(`${DIOXUS} document.body.innerHTML = ${JSON.stringify(BODY)}; true`);
      await cdp.evaluate(SCRIPT);
      await cdp.evaluate(`DirtUi.install({ tokens: ${JSON.stringify(TOKENS)}, platform: '${platform}' }); true`);
      assert.deepEqual(await cdp.evaluate(allowed), { note: fields, find: fields, icon: false, words: false, 'in-preview': false });
    } finally {
      await browser.stop();
    }
  });
}
