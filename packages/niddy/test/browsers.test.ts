// Unit tests for finding code that branches on the browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engineSpecific } from '../src/browsers.ts';

test('finds user-agent sniffing and engine globals', () => {
  assert.equal(engineSpecific('const safari = /Safari/.test(navigator.userAgent);'), 'it reads navigator.userAgent');
  assert.equal(engineSpecific('if (navigator.userAgentData?.brands) {}'), 'it reads navigator.userAgentData');
  assert.equal(engineSpecific("const apple = navigator.vendor === 'Apple Computer, Inc.';"), 'it reads navigator.vendor');
  assert.equal(engineSpecific('if (window.safari) {}'), 'it checks window.safari');
  assert.equal(engineSpecific("const ios = 'MSStream' in window;"), 'it checks for window.MSStream');
  assert.equal(engineSpecific("const firefox = typeof InstallTrigger !== 'undefined';"), 'it checks InstallTrigger');
  assert.equal(engineSpecific('const ie = document.documentMode;'), 'it checks document.documentMode');
});

test('finds feature tests, vendor prefixes and prefixed APIs', () => {
  assert.equal(engineSpecific("if (CSS.supports('selector(:has(a))')) {}"), 'it calls CSS.supports()');
  assert.equal(engineSpecific('@supports (backdrop-filter: blur(4px)) { .bar { opacity: 0.9; } }'), 'it uses @supports');
  assert.equal(engineSpecific('.title { -webkit-line-clamp: 2; }'), 'it uses the -webkit- prefix');
  assert.equal(engineSpecific('@-moz-document url-prefix() { .x { color: red; } }'), 'it uses the -moz- prefix');
  assert.equal(engineSpecific('el.webkitRequestFullscreen();'), 'it uses webkitRequestFullscreen');
  assert.equal(engineSpecific('const style = { WebkitLineClamp: 3 };'), 'it uses WebkitLineClamp');
});

test('ignores ordinary code, the platform, and checks in comments', () => {
  assert.equal(engineSpecific('export const total = (items) => items.reduce((a, b) => a + b.price, 0);'), null);
  assert.equal(engineSpecific('const msDelay = 300; const lang = navigator.language; const os = navigator.platform;'), null);
  assert.equal(engineSpecific('// navigator.userAgent was checked here once\n/* -webkit-line-clamp */\nexport {};'), null);
});
