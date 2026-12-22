import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadCards, makeCard } from "./support/card-harness.mjs";

function render(config = {}) {
  const cards = loadCards();
  const card = makeCard(cards);
  card.setConfig({ type: "custom:mealie-atelier-card", ...config });
  card._render();
  return { card, html: cards.document.markup };
}

test("default keeps the sidebar and the breadcrumb", () => {
  const { html } = render();
  assert.match(html, /<aside class="sidebar">/);
  assert.match(html, /class="breadcrumb"/);
  assert.doesNotMatch(html, /menu-hidden|is-minimal/);
});

const VIEWS = [
  "dashboard",
  "today",
  "discover",
  "recipes",
  "mealplan",
  "pantry",
  "shopping",
  "family",
  "cookbook",
  "manage",
];
const footer = (html) =>
  html.slice(html.indexOf('<footer class="atelier-credit-footer">'), html.indexOf("</footer>"));
const topbar = (html) => {
  const at = html.indexOf('<div class="topbar');
  return at < 0 ? "" : html.slice(at, html.indexOf('<div class="view-stage'));
};
const words = (html) =>
  html
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/<[^>]*>/g, " ")
    .trim();

for (const mode of VIEWS) {
  test(`hidden removes the whole menu bar in the ${mode} view and moves its controls to the footer`, () => {
    for (const config of [{ menu: "hidden" }, { hide_menu: true }]) {
      const { html } = render({ mode, ...config });
      assert.match(html, /class="atelier [^"]*menu-hidden/);
      assert.doesNotMatch(html, /<aside class="sidebar">|<nav class="nav"/);
      assert.equal(topbar(html), "");
      assert.doesNotMatch(
        html,
        /class="breadcrumb"|class="toolbar"><button class="command-launch"/,
      );
      const foot = footer(html);
      for (const action of ["command-open", "settings"])
        assert.match(
          foot,
          new RegExp(`<button [^>]*data-action="${action}"[^>]*aria-label="[^"]+"`),
        );
    }
  });

  test(`icons only leaves no word in the top bar of the ${mode} view`, () => {
    const full = topbar(render({ mode }).html);
    const { html } = render({ mode, menu: "icons" });
    const bar = topbar(html);
    assert.match(html, /class="atelier [^"]*menu-icons/);
    assert.notEqual(words(full), "");
    assert.equal(words(bar), "");
    const actions = (part) => [...part.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(actions(bar), actions(full));
    for (const b of bar.match(/<button [^>]*>/g)) assert.match(b, /aria-label="[^"]+"/);
  });

  test(`full and icons keep the footer of the ${mode} view free of controls`, () => {
    for (const menu of ["full", "icons"])
      assert.doesNotMatch(footer(render({ mode, menu }).html), /<button/);
  });
}

test("hide_menu must be a boolean", () => {
  const card = makeCard(loadCards());
  assert.throws(
    () => card.setConfig({ type: "custom:mealie-atelier-card", hide_menu: "yes" }),
    /Invalid option hide_menu: 'yes'\. Allowed: true, false/,
  );
});

test("a choice on this device wins over the card in a single view too", () => {
  const cards = loadCards();
  const card = makeCard(cards);
  card.setConfig({ type: "custom:mealie-atelier-card", mode: "recipes", menu: "hidden" });
  card._local.menu = "full";
  card._render();
  assert.match(topbar(cards.document.markup), /class="breadcrumb"/);
  card._local.menu = "hidden";
  card._config.menu = "full";
  card._render();
  assert.equal(topbar(cards.document.markup), "");
});

test("kiosk mode and hide_menu work together", () => {
  const { html } = render({ kiosk_mode: true, hide_menu: true });
  assert.match(html, /class="atelier [^"]*kiosk[^"]*menu-hidden/);
  assert.doesNotMatch(html, /<aside class="sidebar">/);
});

test("the command palette takes over Settings and Print only without the menu bar", () => {
  const open = (config) => {
    const { card } = render(config);
    card._modal = "command";
    return card._modalHtml();
  };
  for (const mode of VIEWS)
    assert.match(
      open({ mode, hide_menu: true }),
      /class="command-item"[^>]*data-action="settings"/,
      mode,
    );
  assert.doesNotMatch(open({}), /class="command-item"[^>]*data-action="settings"/);
  assert.doesNotMatch(open({ hide_menu: true }), /data-action="print-/);
  const printable = (config) => {
    const { card } = render(config);
    card._printable = () => true;
    card._modal = "command";
    return card._modalHtml();
  };
  assert.match(printable({ mode: "shopping", menu: "hidden" }), /data-action="print-list"/);
  assert.match(printable({ mode: "mealplan", menu: "hidden" }), /data-action="print-week"/);
  assert.doesNotMatch(printable({ mode: "shopping" }), /data-action="print-/);
});

function makeEditor(config) {
  const cards = loadCards();
  const editor = new (cards.registry.get("mealie-atelier-card-editor"))();
  Object.defineProperty(editor, "isConnected", { value: true });
  editor._hass = { language: "en" };
  editor._wizardMode = false;
  const seen = {};
  editor._emitConfig = () => (seen.last = editor._emittedConfig());
  editor.setConfig({ type: "custom:mealie-atelier-card", ...config });
  return { editor, seen };
}

test("the editor offers the menu bar as a dropdown and drops hide_menu when it is used", () => {
  const { editor, seen } = makeEditor({ hide_menu: true });
  const html = editor.shadowRoot.innerHTML;
  assert.match(html, /<select id="atelier-menu" data-key="menu">/);
  assert.doesNotMatch(html, /data-key="hide_menu"/);
  assert.match(html, /<option value="hidden"\s+selected/);
  editor._handleChange({
    target: { dataset: { key: "menu" }, value: "icons", type: "select-one" },
  });
  assert.equal(seen.last.menu, "icons");
  assert.equal("hide_menu" in seen.last, false);
  editor._handleChange({ target: { dataset: { key: "menu" }, value: "full", type: "select-one" } });
  assert.equal("menu" in seen.last, false);
  assert.equal("hide_menu" in seen.last, false);
});

test("menu must be full, icons or hidden", () => {
  const card = makeCard(loadCards());
  assert.throws(
    () => card.setConfig({ type: "custom:mealie-atelier-card", menu: "tiny" }),
    /Invalid option menu: 'tiny'\. Allowed: full, icons, hidden/,
  );
  for (const menu of ["full", "icons", "hidden"])
    card.setConfig({ type: "custom:mealie-atelier-card", menu });
});

test("menu hidden renders like the older hide_menu, and menu wins over it", () => {
  const hidden = render({ menu: "hidden" }).html;
  assert.doesNotMatch(hidden, /<aside class="sidebar">|class="breadcrumb"/);
  assert.match(hidden, /class="atelier [^"]*menu-hidden/);
  assert.match(render({ hide_menu: true, menu: "full" }).html, /menu-hidden/);
  assert.doesNotMatch(render({ hide_menu: true, menu: "icons" }).html, /menu-hidden/);
  assert.match(render({ hide_menu: true, menu: "icons" }).html, /menu-icons/);
});

test("menu icons keeps the nav, names every button and marks the card", () => {
  const { html } = render({ menu: "icons" });
  assert.match(html, /class="atelier [^"]*menu-icons/);
  assert.match(html, /<aside class="sidebar">/);
  const nav = html.slice(html.indexOf('<nav class="nav"'), html.indexOf("</nav>"));
  const buttons = nav.match(/<button [^>]*data-action="nav"[^>]*>/g);
  assert.ok(buttons.length >= 8);
  for (const b of buttons) assert.match(b, /aria-label="[^"]+" title="[^"]+"/);
  assert.match(render({ menu: "icons", kiosk_mode: true }).html, /kiosk[^"]*menu-icons/);
  assert.doesNotMatch(render().html, /menu-icons/);
});

test("the icons menu has CSS that hides the labels and narrows the rail", () => {
  const css = readFileSync(new URL("../src/design-system/collection.css", import.meta.url), "utf8");
  assert.match(css, /\.atelier\.menu-icons \.sidebar \.nav > button span \{[^}]*clip-path/);
  assert.match(
    css,
    /\.atelier\.menu-icons \.shell:not\(\.single\) \{\s*grid-template-columns: 76px/,
  );
});

test("the web app keeps its content clear of the iOS status bar when the menu is hidden", () => {
  const css = readFileSync(new URL("../dist/mealie-atelier-cards.js", import.meta.url), "utf8");
  assert.match(
    css,
    /@container atelier-card \(max-width: 920px\) \{\s*:host\(\[data-web-app\]\) \.atelier\.menu-hidden \.main \{\s*padding-top: calc\(var\(--ds-page-gutter\) \+ env\(safe-area-inset-top, 0px\)\);/,
  );
});

test("the footer shows in every layout once the menu bar is hidden, with full touch targets", () => {
  const css = readFileSync(new URL("../src/design-system/collection.css", import.meta.url), "utf8");
  for (const style of ["hidden", "icons"])
    assert.match(
      css,
      new RegExp(
        `\\.atelier\\.menu-${style} \\.main > \\.atelier-credit-footer[^{]*\\{\\s*display: flex`,
      ),
    );
  assert.match(css, /\.atelier \.footer-tools \.text-action \{[^}]*min-height: 44px/);
});

test("on a phone the search launcher is as tall as the toolbar buttons beside it", () => {
  const css = readFileSync(
    new URL("../src/design-system/control-refinement.css", import.meta.url),
    "utf8",
  );
  const at = css.indexOf(
    ".atelier .topbar .toolbar .icon-btn,\n  .atelier .topbar .toolbar button.command-launch {",
  );
  assert.ok(at > 0);
  const body = css.slice(at, css.indexOf("}", at));
  assert.match(body, /min-height: 44px/);
  assert.match(body, /height: 44px/);
});

const click = (action, value) => {
  const el = { dataset: { action, value }, closest: () => el, hasAttribute: () => false };
  return {
    target: el,
    currentTarget: el,
    composedPath: () => [el],
    preventDefault() {},
    stopPropagation() {},
  };
};

test("a view picked from the footer's quick actions starts at the top of the card", async () => {
  for (const [menu, top, expected] of [
    ["hidden", -900, 1],
    ["hidden", 40, 0],
    ["full", -900, 0],
  ]) {
    const { card } = render({ menu });
    let calls = 0;
    card.scrollIntoView = () => calls++;
    card.getBoundingClientRect = () => ({ top });
    card._modal = "command";
    await card._handleClick(click("nav", "shopping"));
    assert.equal(card._view, "shopping");
    assert.equal(calls, expected, `nav, ${menu}, card top at ${top}`);
    card._searchRecipes = async () => {};
    card._modal = "command";
    await card._handleClick(click("command-all-results"));
    assert.equal(calls, expected * 2, `all results, ${menu}, card top at ${top}`);
  }
});

test("a view link inside the page keeps the scroll position", async () => {
  const { card } = render({ menu: "hidden" });
  card.scrollIntoView = () => assert.fail("scrolled");
  card.getBoundingClientRect = () => ({ top: -900 });
  await card._handleClick(click("nav", "shopping"));
});
