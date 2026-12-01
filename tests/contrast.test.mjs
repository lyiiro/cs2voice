// Guards the theme palettes in frontend/style.css against contrast regressions:
// text pairs need WCAG AA (4.5:1), control borders and player colours on the
// waveform need 3:1 (non-text contrast).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(rootDir, 'frontend', 'style.css'), 'utf8');

function tokens(selector) {
  const start = css.indexOf(selector + ' {');
  assert.ok(start >= 0, `missing ${selector} block`);
  const body = css.slice(start, css.indexOf('\n}', start));
  const out = {};
  for (const m of body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]] = m[2];
  return out;
}

const dark = tokens(':root');
const light = { ...dark, ...tokens(':root[data-theme="light"]') };

function luminance(hex) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = [
  ['text', 'panel'], ['text', 'bg'], ['text', 'sel'], ['text', 'panel2'],
  ['dim', 'panel'], ['dim', 'bg'], ['dim', 'sel'], ['dim', 'panel2'],
  ['accent2', 'panel'], ['accent2', 'bg'],
  ['on-accent', 'accent'], ['on-mark', 'mark'], ['on-cut', 'cut'], ['on-iso', 'iso'], ['on-ok', 'ok'],
  ['faceit-fg', 'faceit-bg'],
  ['ct', 'panel'], ['t', 'panel'], ['mark', 'panel'], ['cut', 'panel'], ['ok', 'panel'],
  ['alltalk', 'panel'], ['alltalk', 'alltalk-bg'], ['warn', 'warn-bg'],
];

for (const [name, theme] of [['dark', dark], ['light', light]]) {
  test(`${name} theme: text pairs reach 4.5:1`, () => {
    for (const [fg, bg] of TEXT) {
      assert.ok(theme[fg] && theme[bg], `${name}: --${fg} / --${bg} must be hex colours`);
      const r = ratio(theme[fg], theme[bg]);
      assert.ok(r >= 4.5, `${name}: --${fg} on --${bg} is ${r.toFixed(2)}:1`);
    }
  });

  test(`${name} theme: borders, focus and player colours reach 3:1`, () => {
    for (const [fg, bg] of [['line', 'panel'], ['line', 'bg'], ['focus', 'panel'], ['focus', 'bg']]) {
      const r = ratio(theme[fg], theme[bg]);
      assert.ok(r >= 3, `${name}: --${fg} on --${bg} is ${r.toFixed(2)}:1`);
    }
    for (let i = 0; i < 12; i++) {
      const c = theme[`p${i}`];
      assert.ok(c, `${name}: --p${i} missing`);
      const r = ratio(c, theme.sunk);
      assert.ok(r >= 3, `${name}: --p${i} on --sunk is ${r.toFixed(2)}:1`);
    }
  });
}
