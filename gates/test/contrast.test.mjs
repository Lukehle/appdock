import test from 'node:test';
import assert from 'node:assert/strict';
import { relLuminance, contrastRatio, extractThemes, checkPairs } from '../check-contrast.mjs';

// Anchored against published WCAG reference values, not our own math.
test('contrast ratios match published references', () => {
  assert.equal(contrastRatio('#000000', '#ffffff').toFixed(0), '21'); // canonical 21:1
  assert.equal(relLuminance('#ffffff').toFixed(2), '1.00');
  assert.equal(relLuminance('#000000').toFixed(2), '0.00');
  const grey = contrastRatio('#777777', '#ffffff'); // published ≈ 4.48:1
  assert.ok(grey > 4.4 && grey < 4.6, String(grey));
});

test('3-digit hex expands correctly', () => {
  assert.equal(contrastRatio('#000', '#fff').toFixed(0), '21');
});

test('extractThemes separates light root from dark media root, dark inherits light', () => {
  const css = `
    :root { --bg: #ffffff; --ink: #222222; --accent: #2b6cb0; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #111111; --ink: #eeeeee; }
    }`;
  const { light, dark } = extractThemes(css);
  assert.equal(light['--bg'], '#ffffff');
  assert.equal(dark['--bg'], '#111111');
  assert.equal(dark['--accent'], '#2b6cb0'); // inherited — a dark theme missing a token uses light's
});

test('checkPairs flags a failing pair in one theme only', () => {
  const themes = {
    light: { '--ink': '#222222', '--bg': '#ffffff' },
    dark: { '--ink': '#555555', '--bg': '#111111' }, // ~2.7:1 — fails
  };
  const failures = checkPairs(themes, [['--ink', '--bg']]);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].theme, 'dark');
  assert.ok(failures[0].ratio < 4.5);
});

test('unused pairs are skipped, not failed', () => {
  assert.deepEqual(checkPairs({ light: { '--bg': '#fff' } }, [['--missing', '--bg']]), []);
});
