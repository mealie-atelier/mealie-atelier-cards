import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadCards, makeCard } from "./support/card-harness.mjs";
import {
  TINT_REFERENCE,
  hexToRgb,
  isTintColor,
  rgbToOklch,
  tintColor,
  tintDeclarations,
  tintShift,
} from "../src/tint.mjs";
import { tintCss } from "../scripts/tint-css.mjs";

const root = new URL("../", import.meta.url);
const file = (x) => readFileSync(new URL(x, root), "utf8");
const compiled = file("dist/mealie-atelier-cards.js");
const style = compiled.slice(
  compiled.indexOf("const STYLE = `<style>"),
  compiled.indexOf("</style>`;"),
);
const keys = JSON.parse(compiled.match(/const TINT_KEYS = (\[[^\]]*\]);/)[1]);
const triple = (value) => value.split(", ").map(Number);
const PRESETS = ["#e5ad92", "#a8bdef", "#d3adcd", "#d6c07d"];

test("the default sage accent leaves the dark theme exactly as it was", () => {
  assert.equal(tintDeclarations(TINT_REFERENCE, keys), "");
  assert.equal(tintDeclarations(TINT_REFERENCE.toUpperCase(), keys), "");
  assert.equal(tintDeclarations("not a color", keys), "");
});

test("another accent turns every tinted color to its hue and keeps the lightness", () => {
  for (const accent of PRESETS) {
    const css = tintDeclarations(accent, keys);
    for (const key of keys) {
      const match = css.match(new RegExp(`--at-t-${key}:(\\d+, \\d+, \\d+);`));
      assert.ok(match, `${accent} sets --at-t-${key}`);
      const before = rgbToOklch(hexToRgb(`#${key}`));
      const after = rgbToOklch(triple(match[1]));
      assert.ok(Math.abs(after[0] - before[0]) < 0.02, `${accent} ${key} lightness`);
      // Tinted enough to have a hue: it sits near the accent's hue, never on the green.
      if (after[1] > 0.012) {
        const turn = Math.abs(((after[2] - before[2] - tintShift(accent).turn + 540) % 360) - 180);
        assert.ok(turn < 12, `${accent} ${key} hue turned with the accent`);
      }
    }
  }
});

test("a grey accent gives a neutral dark theme", () => {
  const css = tintDeclarations("#a7aaa8", keys);
  for (const [, value] of css.matchAll(/--at-t-[0-9a-f]{6}:([\d, ]+);/g))
    assert.ok(rgbToOklch(triple(value))[1] < 0.01, value);
});

test("tinted colors stay in sRGB with valid bytes", () => {
  for (const accent of [...PRESETS, "#ff0000", "#00ffcc", "#0000ff"])
    for (const key of keys)
      for (const v of triple(tintColor(hexToRgb(`#${key}`), tintShift(accent))))
        assert.ok(Number.isInteger(v) && v >= 0 && v <= 255, `${accent} ${key} ${v}`);
});

test("the build writes green tints as variables with the old color as fallback", () => {
  const css = [
    ".atelier .panel {",
    "  background: #1b241e;",
    "  box-shadow: 0 1px rgba(20, 32, 26, 0.6), 0 2px #080d0cbd;",
    "  color: #e5ad92;",
    "}",
    ".atelier .week-dial .glyph {",
    "  fill: #3e6b48;",
    "}",
    ".atelier .print-paper h3,",
    ".atelier .print-paper p {",
    "  color: #23392c;",
    "}",
    ".atelier .btn {",
    "  background: var(--at-accent, #9dcbb2);",
    "}",
  ].join("\n");
  const found = new Set();
  const out = tintCss(css, found);
  assert.match(out, /background: rgb\(var\(--at-t-1b241e, 27, 36, 30\)\);/);
  assert.match(out, /rgba\(var\(--at-t-14201a, 20, 32, 26\), 0\.6\)/);
  assert.match(out, /rgba\(var\(--at-t-080d0c, 8, 13, 12\), 0\.741\)/);
  assert.match(out, /color: #e5ad92;/, "warm colors are not tints");
  assert.match(out, /fill: #3e6b48;/, "the Week Dial brand mark keeps its green");
  assert.match(out, /color: #23392c;/, "the printed page keeps its green");
  assert.match(out, /var\(--at-accent, #9dcbb2\)/, "the accent literal is not a tint");
  assert.deepEqual([...found].sort(), ["080d0c", "14201a", "1b241e"]);
});

test("no green tint is left as a literal in the dark card styles", () => {
  // Every literal outside exempt rules either is a var() fallback or not a tint at all.
  const leftovers = [];
  let selector = "";
  let pending = "";
  for (const line of style.split("\n")) {
    const trimmed = line.trim();
    // A selector may span lines: everything since the last rule or declaration end belongs to it.
    if (trimmed.endsWith("{")) {
      selector = `${pending} ${trimmed}`;
      pending = "";
    } else if (/[;{}]$/.test(trimmed)) pending = "";
    else pending += ` ${trimmed}`;
    if (/\.light\b|print-paper|week-dial|\.plate\b/.test(selector)) continue;
    const bare = line.replace(/var\(--at-t-[0-9a-f]{6}, [\d, ]+\)/g, "");
    for (const m of bare.matchAll(/#([0-9a-fA-F]{6})\b|rgba?\((\d+), (\d+), (\d+)/g)) {
      const rgb = m[1] ? hexToRgb(`#${m[1]}`) : [m[2], m[3], m[4]].map(Number);
      const hex = rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
      if (isTintColor(rgb) && !["9dcbb2", "a2cdb3", "96c8a7"].includes(hex))
        leftovers.push(`${selector.trim()} ${m[0]}`);
    }
  }
  assert.deepEqual(leftovers, []);
});

test("the card sets the tint only in dark mode with another accent", () => {
  const render = (accent, theme) => {
    const cards = loadCards();
    const card = makeCard(cards);
    card._local = { ...card._local, accent, theme };
    card._render();
    return cards.document.markup;
  };
  assert.doesNotMatch(render("#9dcbb2", "dark"), /--at-t-/);
  assert.doesNotMatch(render("#a8bdef", "light"), /--at-t-/);
  const dark = render("#a8bdef", "dark");
  assert.match(dark, /--at-t-111613:\d+, \d+, \d+;/);
  assert.match(dark, /--at-wash:#a8bdef;/);
  // Text on accent fills turns too: a dark slate ink on periwinkle, not the green one.
  const ink = dark.match(/--at-accent-ink:(#[0-9a-f]{6})/)[1];
  assert.notEqual(ink, "#12221b");
  assert.ok(rgbToOklch(hexToRgb(ink))[0] < 0.3, ink);
});

test("the dialog copies the tint, and the web app page follows the card's palette", () => {
  assert.match(file("src/studio-ui.js"), /\.\.\.TINT_KEYS\.map\(\(key\) => `--at-t-\$\{key\}`\)/);
  const shell = file("web/public/shell.css");
  const darkRoot = shell.slice(shell.indexOf(":root {"), shell.indexOf(":root[data-motion"));
  for (const name of [
    "--shell-ink",
    "--shell-muted",
    "--shell-panel",
    "--shell-panel-raised",
    "--shell-line",
    "--shell-page",
    "--shell-button",
    "--shell-button-hover",
  ])
    assert.match(darkRoot, new RegExp(`${name}:\\s*rgba?\\(var\\(--at-t-`), name);
  for (const [, key] of shell.matchAll(/--at-t-([0-9a-f]{6})/g))
    assert.ok(keys.includes(key), `shell tint ${key} is turned by the card`);
  const html = file("web/public/index.html");
  assert.match(html, /addEventListener\("mealie-atelier-palette-change"/);
  assert.match(html, /decorate\(\(\) => syncShellPalette\(card\._palette\)\)/);
});
