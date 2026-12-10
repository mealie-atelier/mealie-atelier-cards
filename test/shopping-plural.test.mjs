import test from "node:test";
import assert from "node:assert/strict";
import { loadCards, makeCard } from "./support/card-harness.mjs";

const card = (language) => makeCard(loadCards(), { hass: { language, callWS: async () => ({}) } });
const noodle = { name: "Nudel", pluralName: "Nudeln" };
const gram = { name: "Gramm", pluralName: "Gramm", abbreviation: "g", pluralAbbreviation: "g" };
const cup = { name: "Cup", pluralName: "Cups", abbreviation: "c", pluralAbbreviation: "cs" };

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

test("a quantity edit keeps the plural form in the label", () => {
  const c = card("de");
  const item = { quantity: 1, food: noodle, unit: gram, note: "" };
  assert.equal(c._shoppingEditLocal(item, { quantity: 250 }).display, "250 Gramm Nudeln");
});
