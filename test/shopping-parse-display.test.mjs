import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto as crypto } from "node:crypto";
import { loadCards, makeCard } from "./support/card-harness.mjs";

// The vm context has no FormData: a form stub carries its values.
class FormData {
  constructor(form) {
    this.values = form.values;
  }
  entries() {
    return Object.entries(this.values)[Symbol.iterator]();
  }
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const src = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const noodle = { name: "Nudel", pluralName: "Nudeln" };
const gram = { name: "Gramm", pluralName: "Gramm", abbreviation: "g", pluralAbbreviation: "g" };
const cup = { name: "Cup", pluralName: "Cups", fraction: true };
const LIST = { lists: [{ id: "l1", name: "Market" }] };

/** A shopping card whose mutate calls are captured; `nav` and `hass` tune connectivity. */
function setup({ config = {}, hass = {}, nav, features } = {}) {
  const cards = loadCards({
    navigator: nav || { language: "en-US" },
    globals: { crypto, FormData },
  });
  const calls = [];
  const card = makeCard(cards, {
    permissions: { can_write: true, can_manage: false, features },
  });
  card.setConfig({ type: "custom:mealie-atelier-card", ...config });
  card._hass = {
    language: "de",
    user: { id: "u1" },
    callWS: async (msg) => {
      calls.push(plain(msg));
      if (msg.type === "mealie_atelier/shopping") return { ...LIST, items: [] };
      return {};
    },
    ...hass,
  };
  card._data.shopping = { ...LIST, items: [] };
  card._activeList = "l1";
  card._providerActive = "atelier";
  card._render = () => {};
  card._flash = () => {};
  return { card, calls, cards };
}
const typedAdd = (card, note = "250 g Nudeln") => {
  const form = {
    dataset: { form: "shopping-add" },
    values: { note },
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  return card._handleSubmit({ target: { closest: () => form }, preventDefault() {} });
};
const sent = (calls) =>
  calls.filter((c) => c.type === "mealie_atelier/mutate").map((c) => c.payload);
const lostError = () => Object.assign(new Error("Connection lost"), { code: 3 });

test("typed add online sends parse true by default", async () => {
  const { card, calls } = setup();
  await typedAdd(card);
  assert.deepEqual(sent(calls), [{ list_id: "l1", note: "250 g Nudeln", parse: true }]);
});

test("shopping_parse false in the config sends no parse", async () => {
  const { card, calls } = setup({ config: { shopping_parse: false } });
  await typedAdd(card);
  assert.deepEqual(sent(calls), [{ list_id: "l1", note: "250 g Nudeln" }]);
});

test("the Design Studio toggle switches parsing off and ignores non-booleans", async () => {
  const { card, calls } = setup();
  card._setDesign("shopping_parse", "no");
  assert.notEqual(card._design.shopping_parse, "no");
  card._setDesign("shopping_parse", false);
  assert.equal(card._design.shopping_parse, false);
  await typedAdd(card);
  assert.deepEqual(sent(calls), [{ list_id: "l1", note: "250 g Nudeln" }]);
  card._setDesign("shopping_parse", true);
  calls.length = 0;
  await typedAdd(card);
  assert.equal(sent(calls)[0].parse, true);
});

test("the settings checkbox writes shopping_parse", () => {
  const { card } = setup();
  card._handleInput({
    target: { dataset: { input: "shopping-parse" }, checked: false, hasAttribute: () => false },
  });
  assert.equal(card._design.shopping_parse, false);
  card._modal = "settings";
  assert.match(card._modalHtml(), /data-input="shopping-parse"/);
});

test("an offline card sends no parse (connection lost and browser offline)", async () => {
  const lost = setup({ hass: { connected: false } });
  await typedAdd(lost.card);
  assert.deepEqual(sent(lost.calls), [{ list_id: "l1", note: "250 g Nudeln" }]);
  const off = setup({ nav: { language: "en-US", onLine: false } });
  await typedAdd(off.card);
  assert.deepEqual(sent(off.calls), [{ list_id: "l1", note: "250 g Nudeln" }]);
});

test("a queued add keeps only list and text, never parse", async () => {
  const { card, calls } = setup({ features: { offline_queue: true } });
  card._hass.callWS = async (msg) => {
    calls.push(plain(msg));
    if (msg.type === "mealie_atelier/mutate") throw lostError();
    return {};
  };
  assert.equal((await typedAdd(card)) ?? true, true);
  const [op] = plain(card._offlineLoad());
  assert.equal(op.action, "shopping_add");
  assert.deepEqual(op.payload, { list_id: "l1", note: "250 g Nudeln" });
});

test("the cooking studio transfer sends no parse", async () => {
  const { card, calls } = setup();
  card._grocery = [{ name: "Nudeln", amount: 250, unit: "g" }];
  card._atelierDialog = async () => true;
  card._studioNoteAmount = () => ["250", "g"];
  await card._studioSendGroceries();
  const payloads = sent(calls);
  assert.equal(payloads.length, 1);
  assert.equal("parse" in payloads[0], false);
});

const card = (language = "de") => setup({ hass: { language } }).card;

test("shoppingItemParts splits amount, food and note", () => {
  const c = card();
  const parts = (item) => plain(c._shoppingParts(item));
  assert.deepEqual(parts({ quantity: 250, food: noodle, unit: gram }), {
    amount: "250 Gramm",
    food: "Nudeln",
    note: "",
  });
  assert.deepEqual(parts({ quantity: 3, food: noodle }), { amount: "3", food: "Nudeln", note: "" });
  assert.deepEqual(parts({ quantity: 1, food: noodle }), { amount: "", food: "Nudel", note: "" });
  assert.deepEqual(parts({ quantity: 0.5, food: noodle, unit: cup }), {
    amount: "1/2 Cup",
    food: "Nudel",
    note: "",
  });
  assert.deepEqual(parts({ quantity: 250, food: noodle, unit: gram, note: "die guten" }), {
    amount: "250 Gramm",
    food: "Nudeln",
    note: "die guten",
  });
  assert.deepEqual(parts({ quantity: 2, unit: gram, note: "Salz" }), {
    amount: "2 Gramm",
    food: "",
    note: "Salz",
  });
  assert.equal(parts({ note: "Milch" }), null);
  assert.equal(c._shoppingLabel({ quantity: 250, food: noodle, unit: gram }), "250 Gramm Nudeln");
});

test("list row and mini list split amount, bold food and note", () => {
  const { card: c } = setup();
  const item = { id: "i1", quantity: 250, food: noodle, unit: gram, note: "die guten" };
  for (const html of [c._shoppingRow(item), c._shoppingLabelHtml(item)]) {
    assert.match(html, /<span class="shopping-amount">250 Gramm<\/span>/);
    assert.match(html, /<strong class="shopping-food">Nudeln<\/strong>/);
    assert.match(html, /<span class="shopping-note">die guten<\/span>/);
  }
  c._data.shopping.items = [{ ...item, shoppingListId: "l1", checked: false }];
  const mini = c._shoppingLabelHtml(c._data.shopping.items[0]);
  assert.match(mini, /shopping-food/);
  const free = c._shoppingRow({ id: "i2", note: "Milch" });
  assert.match(free, /<span class="shopping-name">Milch<\/span>/);
  assert.doesNotMatch(free, /shopping-(amount|food|note)/);
  const evil = c._shoppingLabelHtml({ quantity: 2, food: { name: "<img src=x>" } });
  assert.doesNotMatch(evil, /<img/);
  assert.match(evil, /&lt;img/);
});

test("print document and preview show the split and no trailing quantity", () => {
  const writes = [];
  const popup = {
    document: { open() {}, write: (h) => writes.push(h), close() {}, getElementById: () => null },
    focus() {},
  };
  const cards = loadCards({ window: { open: () => popup } });
  const c = makeCard(cards, { hass: { language: "de", callWS: async () => ({}) } });
  c._render = () => {};
  c._printKind = "shopping";
  c._activeList = "l1";
  c._data = {
    recipes: { items: [] },
    mealplan: [],
    shopping: {
      ...LIST,
      items: [
        { id: "a", shoppingListId: "l1", quantity: 250, food: noodle, unit: gram, note: "gute" },
        { id: "b", shoppingListId: "l1", quantity: 3, note: "Milch", display: "Milch" },
      ],
    },
  };
  c._print();
  const rows = [...writes[0].matchAll(/<div class="shopping-print-row">(.*?)<\/div>/g)].map(
    (m) => m[1],
  );
  assert.match(rows[0], /<span>250 Gramm <strong>Nudeln<\/strong> gute<\/span>$/);
  assert.doesNotMatch(rows[0], /<b>/);
  assert.match(rows[1], /<span>Milch<\/span><b>3<\/b>/);
  c._modal = "print";
  const html = c._modalHtml();
  assert.match(html, /<span>250 Gramm <strong>Nudeln<\/strong> gute<\/span>/);
  assert.match(html, /<span>Milch<\/span>/);
});

function editorHtml(config) {
  const cards = loadCards();
  const editor = new (cards.registry.get("mealie-atelier-card-editor"))();
  Object.defineProperty(editor, "isConnected", { value: true });
  editor._hass = { language: "de", callWS: async () => ({ entries: [] }) };
  editor._wizardMode = false;
  editor._detectNativeEntries();
  editor.setConfig({ type: "custom:mealie-atelier-card", ...config });
  return editor.shadowRoot.innerHTML;
}

test("the editor checkbox is checked by default and unchecked for false", () => {
  assert.match(editorHtml({}), /data-key="shopping_parse" checked>/);
  assert.doesNotMatch(editorHtml({ shopping_parse: false }), /data-key="shopping_parse" checked/);
  assert.match(editorHtml({ shopping_parse: false }), /data-key="shopping_parse"/);
});

test("the new strings exist in both languages without dashes or ', und'", () => {
  const keys = ["editorShoppingParse", "editorShoppingParseHint", "shoppingParseSetting"];
  for (const lang of ["de", "en"]) {
    const json = JSON.parse(src(`i18n/${lang}.json`));
    for (const key of keys) {
      assert.ok(json[key], `${lang}.${key}`);
      assert.doesNotMatch(json[key], /[—–]/);
      assert.doesNotMatch(json[key], /, und\b/);
    }
  }
});

test("the amount is normal weight and the food bold in the design system", () => {
  const css = src("design-system/foundation.css");
  assert.match(css, /\.shopping-amount,\s*\.atelier \.shopping-note \{\s*font-weight: 400;/);
  assert.match(css, /\.shopping-food \{\s*font-weight: 700;/);
});
