import test from "node:test";
import assert from "node:assert/strict";
import { loadCards, makeCard } from "./support/card-harness.mjs";

const writes = [];
const popup = {
  document: {
    open() {},
    write: (html) => writes.push(html),
    close() {},
    getElementById: () => null,
  },
  focus() {},
};
const printCards = loadCards({ window: { open: () => popup } });
const LIST = { lists: [{ id: "l1", name: "Market" }] };
/** The shopping list print document and the print preview of the given items. */
function printed(items, language = "de") {
  const card = makeCard(printCards, { hass: { language, callWS: async () => ({}) } });
  card._render = () => {};
  card._printKind = "shopping";
  card._activeList = "l1";
  card._data = { recipes: { items: [] }, mealplan: [], shopping: { ...LIST, items } };
  writes.length = 0;
  card._print();
  card._modal = "print";
  const html = card._modalHtml();
  return {
    doc: [...writes[0].matchAll(/<div class="shopping-print-row">.*?<span>(.*?)<\/span>/g)].map(
      (m) => m[1],
    ),
    preview: html.slice(html.indexOf('class="print-paper')),
  };
}

const card = (language) => makeCard(loadCards(), { hass: { language, callWS: async () => ({}) } });
const noodle = { name: "Nudel", pluralName: "Nudeln" };
const gram = { name: "Gramm", pluralName: "Gramm", abbreviation: "g", pluralAbbreviation: "g" };
const cup = {
  name: "Cup",
  pluralName: "Cups",
  abbreviation: "c",
  pluralAbbreviation: "cs",
  fraction: true,
};

test("German shopping item uses the plural food and keeps note (issue 6)", () => {
  const c = card("de");
  const item = {
    display: "175 Gramm Nudel Farfalle",
    note: "Farfalle",
    quantity: 175,
    food: noodle,
    unit: gram,
  };
  assert.equal(c._shoppingLabel(item), "175 Gramm Nudeln Farfalle");
  assert.equal(c._shoppingLabel({ ...item, quantity: 1, unit: null }), "Nudel Farfalle");
  assert.equal(c._shoppingLabel({ ...item, quantity: 3, unit: null, note: "" }), "3 Nudeln");
});

test("English shopping item pluralizes the food only without a unit", () => {
  const c = card("en");
  const food = { name: "Apple", pluralName: "Apples" };
  assert.equal(c._shoppingLabel({ quantity: 3, food }), "3 Apples");
  assert.equal(c._shoppingLabel({ quantity: 3, food, unit: cup }), "3 Cups Apple");
  assert.equal(c._shoppingLabel({ quantity: 1, food, unit: cup }), "1 Cup Apple");
});

test("unit abbreviations and fractions follow Mealie", () => {
  const c = card("en");
  const flour = { name: "Flour" };
  assert.equal(
    c._shoppingLabel({ quantity: 2, food: flour, unit: { ...cup, useAbbreviation: true } }),
    "2 cs Flour",
  );
  assert.equal(
    c._shoppingLabel({ quantity: 1, food: flour, unit: { ...cup, useAbbreviation: true } }),
    "1 c Flour",
  );
  assert.equal(c._shoppingLabel({ quantity: 1.5, food: flour, unit: cup }), "1 1/2 Cups Flour");
  assert.equal(
    c._shoppingLabel({ quantity: 1.5, food: flour, unit: { ...cup, fraction: false } }),
    "1.5 Cups Flour",
  );
});

test("a quantity edit keeps the plural form in the label and the singular display for the ledger", () => {
  const c = card("de");
  const item = { quantity: 1, food: noodle, unit: gram, note: "" };
  const local = c._shoppingEditLocal(item, { quantity: 250 });
  assert.equal(local.display, "250 Gramm Nudel");
  assert.equal(c._shoppingLabel({ ...item, ...local }), "250 Gramm Nudeln");
});

// Mealie v3.32.0, use-recipe-ingredients.ts: the cases the shopping page decides.
test("quantity 0 prints no unit and pluralizes the food, as in Mealie", () => {
  const food = { name: "Apple", pluralName: "Apples" };
  assert.equal(card("en")._shoppingLabel({ quantity: 0, food, unit: cup }), "Apples");
  assert.equal(card("de")._shoppingLabel({ quantity: 0, food: noodle, unit: gram }), "Nudeln");
});

test("a unitless fractional quantity is a fraction, a unit that is no fraction unit gives a decimal", () => {
  const food = { name: "Apple", pluralName: "Apples" };
  assert.equal(card("en")._shoppingLabel({ quantity: 1.5, food }), "1 1/2 Apples");
  assert.equal(card("en")._shoppingLabel({ quantity: 0.5, food }), "1/2 Apple");
  assert.equal(
    card("en")._shoppingLabel({ quantity: 1.25, food, unit: { ...cup, fraction: false } }),
    "1.25 Cups Apple",
  );
  assert.equal(card("en")._shoppingLabel({ quantity: 0.05, food }), "< 1/10 Apple");
});

test("print and offline names use the structured text only for structured items", () => {
  const structured = {
    id: "1",
    shoppingListId: "l1",
    display: "175 Gramm Nudel",
    quantity: 175,
    food: noodle,
    unit: gram,
  };
  const free = { id: "2", shoppingListId: "l1", quantity: 1, note: "Milch", display: "1 Milch" };
  const empty = { id: "3", shoppingListId: "l1" };
  const { doc, preview } = printed([structured, free, empty]);
  assert.deepEqual(doc, ["175 Gramm <strong>Nudeln</strong>", "1 Milch", ""]);
  assert.match(preview, /175 Gramm <strong>Nudeln<\/strong>/);
  assert.match(preview, /1 Milch/);
  assert.doesNotMatch(preview, /Artikel/);
  const c = card("de");
  assert.equal(c._offlineItemName(structured), "175 Gramm Nudeln");
  assert.equal(c._offlineItemName(free), "1 Milch");
});

test("quantity rounds to 3 significant digits, tiny decimals read < 0.001, free text with unit and note", () => {
  const c = card("en");
  const food = { name: "Flour" };
  const kg = { name: "kg", fraction: false };
  assert.equal(c._shoppingLabel({ quantity: 1.23456, food, unit: kg }), "1.23 kg Flour");
  assert.equal(c._shoppingLabel({ quantity: 1234, food, unit: kg }), "1230 kg Flour");
  assert.equal(c._shoppingLabel({ quantity: 0.0004, food, unit: kg }), "< 0.001 kg Flour");
  assert.equal(c._shoppingLabel({ quantity: 2, unit: cup, note: "sugar" }), "2 Cups sugar");
  assert.equal(
    c._shoppingLabel({ quantity: 2, unit: cup, note: "", display: "2 Cups sugar" }),
    "2 Cups sugar",
  );
});
