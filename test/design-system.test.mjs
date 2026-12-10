import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { loadCards, makeCard } from "./support/card-harness.mjs";
const root = new URL("../", import.meta.url);
const file = (x) => readFileSync(new URL(x, root), "utf8");
const compiled = file("dist/mealie-atelier-cards.js");
const compact = (value) => value.replace(/\s+/g, "");
const compactCss = (value) => value.replace(/\s+/g, " ").replace(/\s*([{}:;,>])\s*/g, "$1");
test("tokens and reusable layouts are sourced separately and built into web and HACS", () => {
  for (const name of ["tokens.css", "layout.css", "components.css", "primitives.js"])
    assert.ok(file("src/design-system/" + name).length > 500);
  for (const name of [
    "--ds-space-4",
    "--ds-page-gutter",
    "--ds-control-height",
    "--ds-radius-lg",
    "--ds-content-max",
    "@container atelier-card",
    "ds-grid ds-grid--split",
    "AtelierUI.pageHeader",
    "AtelierUI.metric",
  ])
    assert.ok(compiled.includes(name), name);
  assert.equal(compiled, file("web/public/mealie-atelier-cards.js"));
});
test("shared UI constructors escape all user-supplied fields", () => {
  const text = file("src/design-system/primitives.js");
  for (const pattern of [
    "esc(title)",
    "esc(description)",
    "esc(label)",
    "esc(value)",
    "esc(placeholder)",
  ])
    assert.ok(text.includes(pattern));
  assert.ok(text.includes("Unsafe field name"));
});
test("the shared page, motion and author contracts are built into every surface", () => {
  const tokens = file("src/design-system/tokens.css");
  const layout = file("src/design-system/layout.css");
  const motion = file("src/design-system/motion.css");
  const primitives = file("src/design-system/primitives.js");
  const template = file("src/card-core.template.js");
  const print = file("src/components/print-document.js");
  for (const token of [
    "--ds-space-7",
    "--ds-page-stack-gap",
    "--ds-motion-fast",
    "--ds-motion-base",
    "--ds-motion-enter",
    "--ds-motion-slow",
    "--ds-motion-image",
    "--ds-motion-image-long",
    "--ds-motion-loading",
    "--ds-motion-reduced",
    "--ds-motion-ease",
    "--ds-motion-spring",
    "--ds-motion-linear",
  ])
    assert.ok(tokens.includes(token), token);
  assert.ok(layout.includes(".view-stage.ds-page"));
  assert.ok(layout.includes("atelier-credit-footer"));
  assert.ok(primitives.includes("https://alles-automatisch.de/"));
  assert.ok(primitives.includes('rel="noopener noreferrer"'));
  assert.ok(template.includes("view-stage ds-page"));
  assert.ok(compact(motion).includes("--at-fast:var(--ds-motion-fast)"));
  assert.ok(print.includes("AtelierUI.attribution("));
  const editorStyle = compiled.match(/const EDITOR_STYLE = ("(?:[^"\\]|\\.)*");/);
  assert.ok(editorStyle);
  assert.ok(JSON.parse(editorStyle[1]).includes("--ds-motion-fast: 140ms;"));
});
test("dark and neutral stone-light palettes share central tokens and theme transitions", () => {
  const tokens = file("src/design-system/tokens.css");
  const motion = file("src/design-system/motion.css");
  const template = file("src/card-core.template.js");
  const standalone = file("web/public/index.html");
  assert.match(tokens, /\.atelier\.light\s*\{[^}]*--at-surface:\s*#f4f1eb/s);
  assert.match(tokens, /\.atelier\.light\s*\{[^}]*--at-panel:\s*#fffdfa/s);
  assert.match(
    tokens,
    /\.atelier\.light\s*\{[^}]*--ds-brand-foreground:\s*var\(--at-brand-ink, var\(--at-accent-ink, #fffdfa\)\)/s,
  );
  assert.match(
    tokens,
    /\.atelier\.light\s*\{[^}]*--ds-photo-fallback:\s*linear-gradient\(145deg, #b8b9a6, #66786a\)/s,
  );
  assert.match(file("src/design-system/editorial.css"), /background:\s*var\(--ds-photo-fallback/);
  assert.match(
    template,
    /configuredAccent\.toLowerCase\(\) === DEFAULTS\.accent[\s\S]*?\? "#3e6b48"/,
  );
  assert.match(
    file("src/design-system/polish.css"),
    /\.atelier\.light \.hero:after[\s\S]*rgb\(20 32 26 \/ 94%\)/,
  );
  assert.match(tokens, /\.atelier\.light\s*\{[^}]*color-scheme:\s*light/s);
  assert.match(motion, /\.view-stage\.is-theme-entering/);
  assert.match(template, /mealie-atelier-theme-change/);
  assert.match(template, /mealie-atelier-motion-change/);
  assert.match(standalone, /syncShellTheme\(card\._design\.theme\)/);
  assert.match(standalone, /card\._design\.motion \|\| "expressive"/);
  assert.match(standalone, /normalizedTheme === "light"\s*\?\s*"#f4f1eb"/);
});
test("Ko-fi support is voluntary, discoverable in Design Studio, and styled with shared tokens", () => {
  const dialogs = file("src/components/dialogs.js");
  const styles = file("src/design-system/polish.css");
  const architecture = file("docs/ARCHITECTURE.md");
  assert.ok(dialogs.includes("https://ko-fi.com/allesautomatisch"));
  assert.ok(dialogs.includes('class="settings-group support-group"'));
  assert.ok(dialogs.includes('target="_blank" rel="noopener noreferrer"'));
  assert.ok(styles.includes(".atelier .support-link:focus-visible"));
  assert.ok(styles.includes("var(--ds-space-4)"));
  assert.ok(
    architecture.includes(
      "never use timed prompts, blocking dialogs, repeated banners, or donation gating",
    ),
  );
  const funding = file(".github/FUNDING.yml");
  assert.ok(funding.includes("ko_fi: allesautomatisch"));
});
test("motion values are tokenized across all shared stylesheets", () => {
  const styles = [
    "foundation.css",
    "editorial.css",
    "kitchen.css",
    "motion.css",
    "adaptive.css",
    "layout.css",
    "components.css",
    "controls.css",
    "polish.css",
    "control-refinement.css",
    "editor.css",
  ]
    .map((name) => file("src/design-system/" + name))
    .join("\n");
  assert.doesNotMatch(styles, /(?:\d+(?:\.\d+)?|\.\d+)(?:ms|s)\b|cubic-bezier\(/);
  const shell = file("web/public/shell.css");
  const shellRules = shell.replace(/:root\s*\{[^}]*\}/, "");
  assert.doesNotMatch(shellRules, /(?:\d+(?:\.\d+)?|\.\d+)(?:ms|s)\b|cubic-bezier\(/);
  for (const name of [
    "--ds-motion-fast",
    "--ds-motion-base",
    "--ds-motion-enter",
    "--ds-motion-slow",
    "--ds-motion-ease",
    "--ds-motion-reduced",
  ]) {
    const value = (css) =>
      css.match(new RegExp(name.replaceAll("-", "\\-") + ":\\s*([^;]+);"))?.[1].trim();
    assert.equal(value(shell), value(file("src/design-system/tokens.css")), name + " shell parity");
  }
});
test("inline styles are reserved for validated instance values", () => {
  const sources = [
    "src/card-core.template.js",
    "src/components/views.js",
    "src/components/dialogs.js",
  ];
  const styles = sources.flatMap((path) =>
    [...file(path).matchAll(/style="([^"]*)"/g)].map((match) => match[1]),
  );
  assert.ok(styles.length > 0);
  for (const value of styles)
    assert.match(
      compact(value),
      /^(?:--at-accent:|--at-cols:|width:\$\{\(\(idx\+1\)|background:\$\{color\}|--timer-progress:\$\{progress===null\?0:progress\.toFixed\(2\)\}%)/,
      value,
    );
});
test("container queries handle HA dashboard card width instead of only viewport", () => {
  const text = file("src/design-system/layout.css");
  for (const q of ["max-width: 1180px", "max-width: 860px", "max-width: 760px", "max-width: 430px"])
    assert.ok(text.includes(q), q);
  assert.ok(!text.includes("grid-template-columns:1fr 1.2fr"));
  assert.match(compiled, /scroll-snap-align:\s*center/);
});

test("narrow dialogs keep nutrition actions and recipe-step controls readable", () => {
  const text = file("src/design-system/polish.css");
  assert.ok(compactCss(text).includes("@container atelier-card (max-width:460px)"));
  assert.ok(
    compactCss(text).includes(
      ".atelier .editor-step{grid-template-columns:23px minmax(0,1fr) 44px;}",
    ),
  );
  assert.ok(
    compactCss(text).includes(
      ".atelier .nutri-actions{display:grid;grid-template-columns:minmax(0,1fr);}",
    ),
  );
  assert.ok(
    compactCss(text).includes(
      ".atelier .nutri-actions>.btn{width:100%;min-width:0;white-space:normal;}",
    ),
  );
});

test("iPhone Duo outer and inner display poses have dedicated responsive layouts", () => {
  const text = file("src/design-system/polish.css");
  for (const pose of [
    "@container atelier-card (min-width:600px) and (max-width:760px)",
    "@media (orientation:portrait) and (max-width:520px)",
    "@media (orientation:landscape) and (max-height:520px)",
    "@media (orientation:landscape) and (min-height:521px) and (max-height:700px)",
    "@container atelier-card (min-width:431px) and (max-width:520px)",
    "@container atelier-card (min-width:521px) and (max-width:760px)",
    ".atelier .modal.large:has(> .modal-hero)",
    ".atelier .modal.large:has(> .modal-hero) > .modal-content{grid-column:2;grid-row:1;max-height:100%;overflow-y:auto;padding:18px 17px 22px;}",
    "env(safe-area-inset-top)",
    "env(safe-area-inset-bottom)",
    ".atelier .sidebar .nav>button:focus-visible{outline-offset:-3px;}",
    ".atelier .cook-layout{grid-template-columns:minmax(260px,0.82fr) minmax(0,1.18fr);min-height:0;}",
  ]) {
    const normalized = pose.replace(/\s+/g, " ").replace(/\s*([{}:;,>])\s*/g, "$1");
    assert.ok(compactCss(text).includes(normalized) || compact(text).includes(compact(pose)), pose);
  }
});

test("cooking dialog keeps Back and Next on screen at laptop heights", () => {
  const text = compactCss(file("src/design-system/polish.css"));
  const start = text.indexOf(
    "@media (orientation:landscape) and (min-height:701px) and (max-height:1000px){",
  );
  assert.ok(start >= 0, "laptop-height cooking dialog layout");
  const block = text.slice(start, text.indexOf("@media", start + 10));
  for (const rule of [
    ".atelier .modal.large:has(.cook-layout){display:grid;grid-template-rows:minmax(0,1fr);overflow:hidden;}",
    "position:sticky;bottom:0;",
  ])
    assert.ok(block.includes(rule), rule);
  // A real box (not display: contents) so the sticky bar also pins in Safari.
  assert.match(block, /\.modal\.large:has\(\.cook-layout\) \.cook-controls\{[^}]*display:flex;/);
  assert.match(block, /\.cook-content\{min-height:0;overflow-y:auto;/);
});

test("historical stylesheets and views are migrated into source-owned components", () => {
  for (const legacy of [
    "legacy-base.css",
    "premium-v04.css",
    "studio-v06.css",
    "atelier-motion-v08.css",
  ])
    assert.equal(
      existsSync(new URL("src/" + legacy, root)),
      false,
      "Legacy CSS must not return: " + legacy,
    );
  for (const modern of [
    "foundation.css",
    "editorial.css",
    "kitchen.css",
    "motion.css",
    "adaptive.css",
    "tokens.css",
    "layout.css",
    "components.css",
    "controls.css",
    "polish.css",
  ])
    assert.ok(file("src/design-system/" + modern).length > 400, modern);
  for (const part of [
    "print-document.js",
    "views.js",
    "print-actions.js",
    "nutrition-journal.js",
    "dialogs.js",
    "editor.js",
  ])
    assert.ok(file("src/components/" + part).length > 700, part);
  for (const [part, exportName] of [
    ["views.js", "viewMethods"],
    ["print-actions.js", "printActionMethods"],
    ["nutrition-journal.js", "nutritionJournalMethods"],
    ["dialogs.js", "dialogMethods"],
  ]) {
    const moduleSource = file("src/components/" + part);
    assert.match(moduleSource, new RegExp(`export const ${exportName} = \\{`), part);
    assert.match(compiled, new RegExp(`const ${exportName} = \\{`), part);
  }
  for (const part of ["ATELIER_PRINT_DOCUMENT", "ATELIER_COMPONENT_METHODS", "ATELIER_HA_EDITOR"])
    assert.equal(
      compiled.includes("/* " + part + " */"),
      false,
      "Unresolved build placeholder " + part,
    );
  assert.ok(!file("scripts/build-design-system.mjs").includes("cloneLegacyMedia"));
  assert.equal(compiled, file("web/public/mealie-atelier-cards.js"));
});

test("recipe steps render structured headings and safe proxied photos without inline Mealie HTML", () => {
  const dialogs = file("src/components/dialogs.js");
  const template = file("src/card-core.template.js");
  const css = file("src/design-system/editorial.css");
  assert.ok(dialogs.includes("instructionImages(step)"));
  assert.ok(dialogs.includes('class="step-photo"'));
  assert.ok(dialogs.includes('class="cook-step-figure"'));
  assert.ok(
    dialogs.includes("this._detail.recipeYieldQuantity"),
    "Cooking mode must retain the visible count when Mealie supplies a yield unit",
  );
  assert.ok(dialogs.includes('class="step-section"'));
  assert.ok(compact(template).includes('data-step-id="${esc(id)}"'));
  assert.ok(template.includes("recipe-asset"));
  assert.ok(css.includes(".atelier .cook-step-photo"));
  assert.ok(css.includes(".atelier .step-photos"));
  assert.ok(
    compactCss(file("src/design-system/adaptive.css")).includes(
      ".atelier .cook-controls{order:3;}",
    ),
    "Mobile cooking content must stay ahead of timer utilities",
  );
});

test("the hero eyebrow stays readable on the dark light-theme hero", () => {
  const css = compactCss(file("src/design-system/polish.css"));
  const color = css.match(/\.atelier\.light \.hero \.eyebrow\{color:(#[0-9a-f]{6})/)?.[1];
  assert.ok(color, "light hero eyebrow has its own color");
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // Lightest point the copy sits on: the 86% band of the hero gradient over the photo.
  const ratio = (luminance(color) + 0.05) / (luminance("#392732") + 0.05);
  assert.ok(ratio >= 4.5, `contrast ${ratio.toFixed(2)} is below 4.5`);
});

test("text on accent fills follows the accent: white on dark accents, dark ink on light ones", () => {
  const ink = (accent) => {
    const cards = loadCards();
    const card = makeCard(cards);
    card._local = { ...card._local, accent, theme: "dark" };
    card._render();
    return cards.document.markup.match(/--at-accent-ink:(#[0-9a-f]{6})/)?.[1];
  };
  assert.equal(ink("#3e6b48"), "#fffdfa");
  assert.equal(ink("#1f3a8a"), "#fffdfa");
  assert.equal(ink("#9dcbb2"), "#12221b");
  // In dark mode the dark ink takes the accent's hue like the surfaces: still dark, no longer green.
  const honey = ink("#f2c94c");
  assert.notEqual(honey, "#12221b");
  assert.ok(
    parseInt(honey.slice(1, 3), 16) < 0x30 && parseInt(honey.slice(3, 5), 16) < 0x30,
    honey,
  );
});
test("enter animations do not hold their end frame, so text is not left on a blurred layer", () => {
  const motion = file("src/design-system/motion.css");
  const uses = [...motion.matchAll(/animation:\s*at-(?:view|theme)-enter[^;]*;/g)].map((m) => m[0]);
  assert.ok(uses.length >= 4, "enter animations found");
  for (const rule of uses) {
    assert.match(rule, /\bbackwards;$/, rule);
  }
});

test("the sidebar identity shows the Week Dial mark, not the old leaf tile", () => {
  const identity = compiled.match(/<div class="identity">[^`]*?<\/div><div><strong>/)?.[0] ?? "";
  assert.ok(identity.includes("${WEEK_DIAL_MARK}"), "identity renders the Week Dial constant");
  assert.doesNotMatch(identity, /icon\("leaf"/);
  const mark = compiled.match(/const WEEK_DIAL_MARK =\s*'([^']+)'/)?.[1] ?? "";
  for (const part of ["plate", "today", "rim", "glyph"])
    assert.ok(mark.includes(`class="${part}"`), part);
  assert.doesNotMatch(mark, /fill="#/, "colours come from the theme CSS, not from the markup");
});

test("the Week Dial mark has contrast on the light sidebar: Night plate instead of the cream plate", () => {
  const css = file("src/design-system/editorial.css");
  const fillOf = (selector) =>
    css.match(
      new RegExp(`${selector.replaceAll(".", "\\.")}\\s*\\{\\s*fill:\\s*(#[0-9a-f]{6})`),
    )?.[1];
  assert.equal(fillOf(".atelier .week-dial .plate"), "#f2e9d8", "dark theme keeps the cream plate");
  assert.equal(
    fillOf(".atelier.light .week-dial .plate"),
    "#14201a",
    "light theme uses the Night plate",
  );
  assert.equal(fillOf(".atelier.light .week-dial .rim"), "#2b3b31");
  assert.equal(fillOf(".atelier.light .week-dial .glyph"), "#9dcbb2");
});

test("in the light theme the ink on brand fills is chosen against the darkened brand, not the raw accent", () => {
  const ink = (accent) => {
    const cards = loadCards();
    const card = makeCard(cards);
    card._local = { ...card._local, accent, theme: "light" };
    card._render();
    return cards.document.markup.match(/--at-brand-ink:(#[0-9a-f]{6})/)?.[1];
  };
  // A mid tone whose raw accent takes dark ink but whose darkened light-theme brand needs light ink.
  const raw = (accent) => {
    const cards = loadCards();
    const card = makeCard(cards);
    card._local = { ...card._local, accent, theme: "light" };
    card._render();
    return cards.document.markup.match(/--at-accent-ink:(#[0-9a-f]{6})/)?.[1];
  };
  assert.equal(ink("#3e6b48"), "#fffdfa");
  assert.equal(ink("#f2c94c"), "#12221b");
  const probe = "#808080";
  assert.equal(raw(probe), "#12221b");
  assert.equal(ink(probe), "#fffdfa");
});

test("architecture doc groups the Bridge WebSocket surface and does not list a stale seven-command set", () => {
  const architecture = file("docs/ARCHITECTURE.md");
  assert.ok(!architecture.includes("{recipes,recipe,mealplan,shopping,metadata,mutate,status}"));
  for (const group of ["upload_*", "nutrition_*", "studio_*", "sync_*", "offline_replay"]) {
    assert.ok(architecture.includes(group), `${group} is documented`);
  }
  assert.ok(!/^\s*\|\s{20,}\/api\//m.test(architecture), "diagram keeps its inner | column");
  assert.ok(!file("docs/FAQ.md").includes("Open an Issue"));
});
