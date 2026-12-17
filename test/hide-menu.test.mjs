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

test("the editor checkbox emits hide_menu", () => {
  const cards = loadCards();
  const editor = new (cards.registry.get("mealie-atelier-card-editor"))();
  Object.defineProperty(editor, "isConnected", { value: true });
  editor._hass = { language: "en" };
  editor._wizardMode = false;
  let last;
  editor._emitConfig = () => (last = editor._emittedConfig());
  editor.setConfig({ type: "custom:mealie-atelier-card" });
  assert.match(editor.shadowRoot.innerHTML, /data-key="hide_menu"\s*>/);
  editor._handleChange({
    target: { dataset: { key: "hide_menu" }, checked: true, type: "checkbox" },
  });
  assert.equal(last.hide_menu, true);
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
