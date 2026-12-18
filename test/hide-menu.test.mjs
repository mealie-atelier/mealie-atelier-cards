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

test("hide_menu drops the nav and breadcrumb but keeps launcher and gear", () => {
  const { html } = render({ hide_menu: true });
  assert.doesNotMatch(html, /<aside class="sidebar">|<nav class="nav"/);
  assert.doesNotMatch(html, /class="breadcrumb"/);
  assert.match(html, /class="atelier [^"]*menu-hidden/);
  assert.match(html, /class="topbar is-minimal"/);
  assert.match(html, /data-action="command-open"/);
  assert.match(html, /data-action="settings"/);
});

test("hide_menu must be a boolean", () => {
  const card = makeCard(loadCards());
  assert.throws(
    () => card.setConfig({ type: "custom:mealie-atelier-card", hide_menu: "yes" }),
    /Invalid option hide_menu: 'yes'\. Allowed: true, false/,
  );
});

test("a single view only loses its breadcrumb", () => {
  const { html } = render({ mode: "today", hide_menu: true });
  assert.doesNotMatch(html, /class="breadcrumb"/);
  assert.doesNotMatch(html, /menu-hidden|is-minimal/);
  assert.match(html, /data-action="refresh"/);
  assert.match(html, /data-action="settings"/);
});

test("kiosk mode and hide_menu work together", () => {
  const { html } = render({ kiosk_mode: true, hide_menu: true });
  assert.match(html, /class="atelier [^"]*kiosk[^"]*menu-hidden/);
  assert.doesNotMatch(html, /<aside class="sidebar">/);
});

test("the command palette offers Settings only without the menu bar", () => {
  const open = (config) => {
    const { card } = render(config);
    card._modal = "command";
    return card._modalHtml();
  };
  assert.match(open({ hide_menu: true }), /class="command-item"[^>]*data-action="settings"/);
  assert.doesNotMatch(open({}), /class="command-item"[^>]*data-action="settings"/);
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
  assert.doesNotMatch(render({ menu: "icons", mode: "today" }).html, /menu-icons/);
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

test("the web app keeps the icon row clear of the iOS status bar when the menu is hidden", () => {
  const css = readFileSync(new URL("../dist/mealie-atelier-cards.js", import.meta.url), "utf8");
  assert.match(
    css,
    /@container atelier-card \(max-width: 920px\) \{\s*:host\(\[data-web-app\]\) \.atelier\.menu-hidden \.topbar\.is-minimal \{\s*margin-top: env\(safe-area-inset-top, 0px\);/,
  );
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
