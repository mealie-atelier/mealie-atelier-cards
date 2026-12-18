import test from "node:test";
import assert from "node:assert/strict";
import { loadCards, makeCard } from "./support/card-harness.mjs";

const category = (slug, name) => ({ id: slug, slug, name });
const recipe = (i, cat) => ({
  slug: `r${i}`,
  name: `Recipe ${i}`,
  tags: [{ id: i % 2 ? "t1" : "t2" }],
  recipeCategory: [cat],
});
const fish = category("fish", "Fisch");
const beef = category("beef", "Rindfleisch");
const catalog = Array.from({ length: 10 }, (_, i) => recipe(i, i < 3 ? fish : beef));

const newCard = ({ filters = true, categories } = {}) => {
  const card = makeCard(loadCards(), {
    permissions: { can_write: true, can_manage: true, features: { recipe_list_filters: filters } },
    hass: { language: "en", callWS: async () => ({}), callService: async () => ({}) },
  });
  card._render = () => {};
  card._cookbooksRequested = true;
  card._studioCookbooks = [];
  card._recipeCategories = categories ?? [
    category("soup", "Suppe"),
    fish,
    { name: "No slug" },
    beef,
    category("apple", "Äpfel"),
  ];
  card._data.recipes = { items: catalog, total: 10, page: 1, per_page: 24 };
  card._recipesTotal = 10;
  return card;
};
const click = (card, action, value) =>
  card._handleClick({
    target: { closest: () => ({ dataset: { action, value } }) },
    preventDefault() {},
  });
const rows = (html) =>
  [...html.matchAll(/<li role="option".*?<span class="book-name">(.*?)<\/span>/g)].map((m) => m[1]);

test("the category field is hidden for the native provider, without the flag and without categories", () => {
  assert.match(newCard()._recipeTools(), /data-kind="category"/);
  const native = newCard();
  native._providerActive = "home_assistant";
  assert.doesNotMatch(native._recipeTools(), /data-kind="category"/);
  assert.doesNotMatch(newCard({ filters: false })._recipeTools(), /data-kind="category"/);
  assert.doesNotMatch(
    newCard({ categories: [{ name: "No slug" }] })._recipeTools(),
    /data-kind="category"/,
  );
  assert.doesNotMatch(newCard({ categories: [] })._recipeTools(), /data-kind="category"/);
});

test("the options are All first, then the named categories sorted in the card language", () => {
  const card = newCard();
  card._bookOpen = true;
  card._bookKind = "category";
  const html = card._bookFilterField("category");
  assert.deepEqual(rows(html), ["All categories", "Äpfel", "Fisch", "Rindfleisch", "Suppe"]);
  assert.match(html, /aria-labelledby="category-label"/);
  assert.doesNotMatch(card._bookFilterField("book"), /role="listbox"/);
});

test("choosing a category sends categories:[slug] on page 1 and combines with search and favorites", async () => {
  const card = newCard();
  const sent = [];
  card._ws = async (type, payload) => {
    sent.push(payload);
    return { items: [], total: 0, page: 1, per_page: 24 };
  };
  card._page = 3;
  card._query = "pan";
  card._favoritesOnly = true;
  card._bookOpen = true;
  card._bookKind = "category";
  click(card, "book-pick", "fish");
  await new Promise((r) => setImmediate(r));
  assert.equal(card._categoryFilter, "fish");
  assert.equal(card._bookOpen, false);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0])), {
    page: 1,
    per_page: card._pageSize(),
    search: "pan",
    favorites_only: true,
    categories: ["fish"],
  });
  card._categoryFilter = "";
  assert.equal("categories" in card._recipesPayload(), false);
});

test("the native provider ignores a chosen category in the payload", () => {
  const card = newCard();
  card._categoryFilter = "fish";
  card._providerActive = "home_assistant";
  assert.equal("categories" in card._recipesPayload(), false);
});

test("a category narrows the cookbook list locally, so both filters intersect", () => {
  const card = newCard();
  card._studioCookbooks = [
    {
      id: "b",
      slug: "b",
      name: "B",
      queryFilter: {
        parts: [{ attributeName: "tags.id", relationalOperator: "IN", value: ["t1"] }],
      },
    },
  ];
  card._fullCatalog = catalog;
  card._cookbookFilter = "b";
  assert.equal(card._bookFilterList().length, 5);
  card._categoryFilter = "fish";
  assert.deepEqual(
    card._bookFilterList().map((r) => r.slug),
    ["r1"],
  );
  card._setCategoryFilter("beef");
  assert.equal(card._bookFilterList().length, 4);
});

test("the count line and the totals treat a category like a search", () => {
  const card = newCard();
  assert.equal(card._recipeCount(), "10 recipes");
  card._categoryFilter = "fish";
  card._data.recipes = { items: catalog.slice(0, 3), total: 3, page: 1, per_page: 24 };
  assert.equal(card._recipeCount(), "3 of 10 recipes");
  assert.doesNotMatch(card._recipes(6), /\d \/ 03/);
  card._noteRecipes({ total: 3 }, { categories: ["fish"] });
  assert.equal(card._recipesTotal, 10);
});

test("an empty category result names the category and is not the empty library", () => {
  const card = newCard();
  card._categoryFilter = "fish";
  card._data.recipes = { items: [], total: 0, page: 1, per_page: 24 };
  assert.equal(card._libraryEmpty(), false);
  assert.match(card._recipes(), /no recipes in the category “Fisch”/);
  assert.doesNotMatch(card._recipes(), /Empty library|library is empty/i);
});

test("an empty result with a category plus favorites or a cookbook blames the combination, not the category", () => {
  const card = newCard();
  card._categoryFilter = "fish";
  card._favoritesOnly = true;
  card._data.recipes = { items: [], total: 0, page: 1, per_page: 24 };
  assert.match(card._recipes(), /No recipe matches all the filters you chose/);
  assert.doesNotMatch(card._recipes(), /no recipes in the category/);
  const book = newCard();
  book._studioCookbooks = [
    {
      id: "b",
      slug: "b",
      name: "B",
      queryFilter: {
        parts: [{ attributeName: "tags.id", relationalOperator: "IN", value: ["none"] }],
      },
    },
  ];
  book._fullCatalog = catalog;
  book._cookbookFilter = "b";
  book._categoryFilter = "fish";
  assert.match(book._recipes(), /No recipe matches all the filters you chose/);
});
