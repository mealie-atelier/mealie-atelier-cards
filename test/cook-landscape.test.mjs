import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Issue 11: in a landscape cooking dialog with two columns the tools and timer panel sits under the photo.
const compiled = readFileSync(new URL("../dist/mealie-atelier-cards.js", import.meta.url), "utf8");
const style = compiled.slice(
  compiled.indexOf("const STYLE = `<style>"),
  compiled.indexOf("</style>`;"),
);
const LAYOUT = ".atelier .modal.large:has(.cook-layout) > .cook-layout";

/** Bodies of every rule whose selector is exactly this one. */
function rules(css, selector) {
  const out = [];
  let at = css.indexOf(`${selector} {`);
  while (at >= 0) {
    const open = css.indexOf("{", at);
    out.push(css.slice(open + 1, css.indexOf("}", open)));
    at = css.indexOf(`${selector} {`, open);
  }
  return out;
}

/** The CSS from a query header to the end of its block. */
function block(css, header) {
  const start = css.indexOf(header);
  assert.ok(start >= 0, `missing ${header}`);
  let depth = 0;
  for (let i = css.indexOf("{", start); i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}" && --depth === 0) return css.slice(start, i + 1);
  }
  throw new Error("unbalanced block");
}

for (const [name, header] of [
  [
    "a landscape phone",
    "@media (orientation: landscape) and (max-height: 700px) {\n  .atelier .modal.large:has(.cook-layout) > .cook-layout {",
  ],
  [
    "a wide card on a taller landscape screen",
    "@container atelier-card (min-width: 761px) {\n    .atelier .modal.large:has(.cook-layout) > .cook-layout {",
  ],
]) {
  test(`the timer panel sits under the photo and the step text spans to the bar on ${name}`, () => {
    const css = block(style, header);
    // The step column and the controls lend their children to the layout grid; DOM and Tab order stay.
    assert.match(
      css,
      /> \.cook-content,\s*\S[^{]*> \.cook-content > \.cook-controls \{\s*display: contents;/,
    );
    assert.match(rules(css, `${LAYOUT} > .cook-visual`)[0], /grid-area:\s*1 \/ 1 \/ 5 \/ 2/);
    assert.match(rules(css, `${LAYOUT} .cook-utility`)[0], /grid-area:\s*6 \/ 1 \/ 8 \/ 2/);
    assert.match(
      rules(css, `${LAYOUT} .cook-content > .cook-stage`)[0],
      /grid-area:\s*4 \/ 2 \/ 7 \/ 3/,
    );
    assert.match(rules(css, `${LAYOUT} .cook-actions`)[0], /grid-area:\s*7 \/ 2/);
    // The panel row may shrink below its content (it scrolls then), so the bar never leaves the dialog.
    assert.match(
      rules(css, LAYOUT)[0],
      /grid-template-rows:\s*auto auto auto minmax\(0, 1fr\) auto minmax\(0, auto\) auto/,
    );
  });
}

test("the landscape split comes after every other cooking rule and leaves portrait alone", () => {
  const build = readFileSync(
    new URL("../scripts/build-design-system.mjs", import.meta.url),
    "utf8",
  );
  const list = build.slice(
    build.indexOf("const cssFiles"),
    build.indexOf("];", build.indexOf("const cssFiles")),
  );
  assert.ok(list.trim().endsWith('"src/design-system/cook-landscape.css",'));
  const source = readFileSync(
    new URL("../src/design-system/cook-landscape.css", import.meta.url),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  for (const query of source.matchAll(/@media ([^{]+)\{/g))
    assert.match(query[1], /^\(orientation: landscape\)/);
});

test("the phone dialog height follows the display size zoom", () => {
  const css = block(
    style,
    "@media (orientation: landscape) and (max-height: 700px) {\n  .atelier .modal.large:has(.cook-layout) {",
  );
  assert.match(css, /height: calc\(100dvh \/ var\(--at-zoom, 1\)\);/);
});

test("a timer name on a landscape phone stays whole on one line instead of breaking mid-word", () => {
  const body = rules(style, ".atelier .modal.large:has(.cook-layout) .cook-timer-copy strong").join(
    "",
  );
  assert.match(body, /hyphens: manual/);
  assert.match(body, /white-space: nowrap/);
  assert.match(body, /text-overflow: ellipsis/);
});

test("the smallest landscape phones give the panel column half the width", () => {
  const at = style.indexOf(
    "@media (orientation: landscape) and (max-height: 700px) and (max-width: 760px)",
  );
  assert.ok(at > 0);
  assert.match(
    style.slice(at, at + 400),
    /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1\.04fr\)/,
  );
});
