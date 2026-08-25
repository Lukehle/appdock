#!/usr/bin/env node
// WCAG contrast gate for token-based stylesheets. Zero dependencies.
//
//   node check-contrast.mjs <styles.css> [pairs.json]
//
// Reads CSS custom properties from the bare `:root` block (light theme) and
// from `:root` inside a `prefers-color-scheme: dark` media block (dark theme),
// then checks declared foreground/background pairs against WCAG AA (4.5:1 for
// text). Both themes are checked — a palette that passes in light and fails in
// dark is the classic silent regression this gate exists to catch.
//
// Default pairs match the appdock template's token names; pass a pairs.json
// ([["--ink","--bg"], ...]) to override. Exit 1 on any failure.

import fs from 'node:fs';

const AA_TEXT = 4.5;
const DEFAULT_PAIRS = [
  ['--ink', '--bg'],
  ['--ink', '--card'],
  ['--muted', '--bg'],
  ['--muted', '--card'],
  ['--accent', '--bg'],
];

export function relLuminance(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fgHex, bgHex) {
  const [l1, l2] = [relLuminance(fgHex), relLuminance(bgHex)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Extract {light: {token: hex}, dark: {token: hex}} from a stylesheet. */
export function extractThemes(css) {
  const grab = (block) => {
    const tokens = {};
    for (const m of block.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*[;}]/g)) tokens[m[1]] = m[2];
    return tokens;
  };
  const light = {};
  const dark = {};
  // Light: every :root block NOT inside a dark media query. Simplification:
  // take the first :root block for light, and any :root inside a
  // prefers-color-scheme: dark media block for dark.
  const rootBlocks = [...css.matchAll(/:root[^{]*\{([^}]*)\}/g)];
  const darkMedia = css.match(/@media[^{]*prefers-color-scheme:\s*dark[^{]*\{([\s\S]*?)\}\s*\}/);
  const darkInner = darkMedia ? darkMedia[1] : '';
  for (const block of rootBlocks) {
    const isDark = darkInner.includes(block[1]);
    Object.assign(isDark ? dark : light, grab(block[1]));
  }
  return { light, dark: { ...light, ...dark } };
}

export function checkPairs(themes, pairs = DEFAULT_PAIRS, minimum = AA_TEXT) {
  const failures = [];
  for (const [themeName, tokens] of Object.entries(themes)) {
    for (const [fg, bg] of pairs) {
      if (!tokens[fg] || !tokens[bg]) continue; // pair not used in this sheet
      const ratio = contrastRatio(tokens[fg], tokens[bg]);
      if (ratio < minimum) {
        failures.push({ theme: themeName, fg, bg, ratio: Number(ratio.toFixed(2)), minimum });
      }
    }
  }
  return failures;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const [cssPath, pairsPath] = process.argv.slice(2);
  if (!cssPath) { console.error('usage: check-contrast.mjs <styles.css> [pairs.json]'); process.exit(2); }
  const css = fs.readFileSync(cssPath, 'utf8');
  const pairs = pairsPath ? JSON.parse(fs.readFileSync(pairsPath, 'utf8')) : DEFAULT_PAIRS;
  const failures = checkPairs(extractThemes(css), pairs);
  if (failures.length) {
    for (const f of failures) console.error(`FAIL [${f.theme}] ${f.fg} on ${f.bg}: ${f.ratio}:1 (needs ${f.minimum}:1)`);
    process.exit(1);
  }
  console.log(`contrast: all checked pairs pass ${AA_TEXT}:1 in both themes (${cssPath})`);
}
