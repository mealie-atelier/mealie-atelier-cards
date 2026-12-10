import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadCards, makeCard } from "./support/card-harness.mjs";

const preview = readFileSync("demo/preview.html", "utf8");
const between = (start, end) => preview.slice(preview.indexOf(start), preview.indexOf(end));

/** Runs the demo's own start-list code on the given recipe rows. */
function startList(details, demoLanguage) {
  const display = between("// demo-display-start", "// demo-display-end");
  const block = between("// demo-start-list-start", "// demo-start-list-end");
  assert.ok(display.includes("mealieDisplay") && block.includes("shoppingItems"));
  return new Function("details", "demoLanguage", `${display}\n${block}\nreturn shoppingItems;`)(
    details,
    demoLanguage,
  );
}

const rows = [
  {
    display: "2 EL Olivenöl",
    quantity: 2,
    unit: { name: "EL", pluralName: "EL" },
    food: { name: "Olivenöl" },
    note: "",
  },
  {
    display: "1 Zwiebel, in dünnen Streifen",
    quantity: 1,
    unit: null,
    food: { name: "Zwiebel", pluralName: "Zwiebeln" },
    note: "in dünnen Streifen",
  },
  { display: "Salz nach Geschmack", note: "Salz nach Geschmack", quantity: 0 },
];

test("the demo starts with parsed shopping rows, shown like Mealie with the food bold", () => {
  const items = startList([{ recipeIngredient: rows }, { recipeIngredient: rows }], "de");
  assert.equal(items.length, 5);
  assert.deepEqual(
    items.map((item) => item.display),
    [
      "2 EL Olivenöl",
      "1 Zwiebel in dünnen Streifen",
      "Salz nach Geschmack",
      "2 EL Olivenöl",
      "1 Zwiebel in dünnen Streifen",
    ],
  );
  assert.equal(items.filter((item) => item.checked).length, 1);
  assert.equal(items[0].food.name, "Olivenöl");
  assert.equal(items[2].food, undefined);
  // The amount is stored once: in quantity for a parsed row, in the note only for free text (quantity 0).
  // The edit dialog shows note and quantity side by side, "1 EL Olivenöl" with Menge 2 would double the oil.
  for (const item of items) {
    if (item.food) assert.doesNotMatch(item.note || "", /^\d/, item.display);
    else assert.equal(item.quantity, 0, item.display);
  }

  const cards = loadCards();
  const card = makeCard(cards, { hass: { language: "de", callWS: async () => ({}) } });
  const html = items.map((item) => card._shoppingLabelHtml(item));
  assert.match(
    html[0],
    /<span class="shopping-amount">2 EL<\/span> <strong class="shopping-food">Olivenöl<\/strong>/,
  );
  assert.match(
    html[1],
    /<strong class="shopping-food">Zwiebel<\/strong> <span class="shopping-note">in dünnen Streifen<\/span>/,
  );
  assert.doesNotMatch(html[2], /shopping-food/);
});
