import test from "node:test";
import assert from "node:assert/strict";
import { loadCards, makeCard } from "./support/card-harness.mjs";

const signed = (exp) =>
  `/api/mealie_atelier/image/e1/soup?authSig=h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`;

function photos(imageUrl) {
  const cards = loadCards();
  const card = makeCard(cards);
  card._view = "recipes";
  card._data.recipes = {
    items: [{ id: "soup", slug: "soup", name: "soup", image: "aaaa", imageUrl }],
  };
  card._render();
  return [...cards.document.markup.matchAll(/<img class="[^"]*" src="([^"]*)"/g)].map((m) => m[1]);
}

test("an expired signed photo URL is never put into the page", () => {
  assert.deepEqual(photos(signed(Math.floor(Date.now() / 1000) - 60)), []);
});

test("a signed photo URL that is still valid renders", () => {
  const url = signed(Math.floor(Date.now() / 1000) + 3600);
  assert.deepEqual(photos(url), [url]);
});

test("returning to the page fetches again only when the data is old", () => {
  const cards = loadCards();
  const card = makeCard(cards);
  let fetches = 0;
  card._refresh = () => fetches++;
  card._wakeLock = { resume() {} };
  cards.document.visibilityState = "visible";

  card._fetchedAt = Date.now() - 10 * 60 * 1000;
  card._boundVisibility();
  assert.equal(fetches, 0);

  card._fetchedAt = Date.now() - 100 * 60 * 1000;
  card._boundVisibility();
  assert.equal(fetches, 1);
});

const MINUTE = 60 * 1000;
const at = (ms) => Math.floor(ms / 1000);

function renderedPhotos(cards, card, items) {
  card._data.recipes = { items };
  card._render();
  return [...cards.document.markup.matchAll(/<img class="[^"]*" src="([^"]*)"/g)].map((m) => m[1]);
}

test("a remembered photo URL that expired is replaced by the fresh one", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const cards = loadCards();
  const card = makeCard(cards);
  card._view = "recipes";
  const start = Date.now();
  // The first fetch got a short signature: it ends before the 90 min reuse window does.
  const first = signed(at(start + 30 * MINUTE));
  const recipe = (imageUrl) => ({
    id: "soup",
    slug: "soup",
    name: "soup",
    image: "aaaa",
    imageUrl,
  });
  assert.deepEqual(renderedPhotos(cards, card, [recipe(first)]), [first]);
  t.mock.timers.tick(60 * MINUTE);
  const fresh = signed(at(Date.now() + 120 * MINUTE));
  assert.deepEqual(renderedPhotos(cards, card, [recipe(fresh)]), [fresh]);
});

test("an expired photo URL without a photo hash stays out of the page too", () => {
  const cards = loadCards();
  const card = makeCard(cards);
  card._view = "recipes";
  const expired = signed(at(Date.now()) - 60);
  assert.deepEqual(
    renderedPhotos(cards, card, [{ id: "soup", slug: "soup", name: "soup", imageUrl: expired }]),
    [],
  );
});

test("printing a recipe leaves out an expired photo and keeps a valid one", () => {
  const { buildPrintDocument } = loadCards();
  const print = (imageUrl) =>
    buildPrintDocument("recipe", {
      recipe: { name: "Soup", imageUrl, recipeIngredient: [], recipeInstructions: [] },
      locale: "en-US",
      settings: { print_image: true },
    });
  const valid = signed(at(Date.now()) + 3600);
  assert.ok(print(valid).includes(`src="${valid}"`));
  assert.ok(!print(signed(at(Date.now()) - 60)).includes("authSig"));
});

test("a wall tablet that stays visible fetches again on a Home Assistant update, once a minute at most", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const cards = loadCards();
  const card = makeCard(cards);
  let fetches = 0;
  card._refresh = () => fetches++;
  card._didLoad = true;
  card._fetchedAt = Date.now();
  const hass = { language: "en", callWS: async () => ({}) };

  card.hass = hass;
  assert.equal(fetches, 0, "fresh data is not fetched again");

  t.mock.timers.tick(100 * MINUTE);
  cards.document.visibilityState = "hidden";
  card.hass = hass;
  assert.equal(fetches, 0, "a hidden page waits for its return");

  cards.document.visibilityState = "visible";
  card.hass = hass;
  card.hass = hass;
  assert.equal(fetches, 1, "one fetch for a burst of updates");

  t.mock.timers.tick(61 * 1000);
  card.hass = hass;
  assert.equal(fetches, 2, "a fetch that did not renew the data is tried again a minute later");
});

test("a failed fetch keeps the data marked old, a successful one renews it with the open dialog's photos", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const cards = loadCards();
  const card = makeCard(cards);
  const old = Date.now() - 100 * MINUTE;
  const oldPhoto = signed(at(old + 120 * MINUTE));
  card._modal = "cook";
  card._detail = {
    slug: "soup",
    name: "Soup, edited here",
    imageUrl: oldPhoto,
    recipeInstructions: [{ id: "s1", text: "Stir", imageUrls: [oldPhoto] }],
  };
  card._fetchedAt = old;

  card._ws = async () => {
    throw Object.assign(new Error("offline"), { code: "cannot_connect" });
  };
  await card._refresh();
  assert.equal(card._fetchedAt, old);

  const freshPhoto = signed(at(Date.now() + 120 * MINUTE));
  card._ws = async (type) => {
    if (type === "recipe")
      return {
        slug: "soup",
        name: "Soup",
        imageUrl: freshPhoto,
        recipeInstructions: [{ id: "s1", text: "Stir", imageUrls: [freshPhoto] }],
      };
    if (type === "recipes") return { items: [] };
    if (type === "shopping") return { lists: [], items: [] };
    if (type === "status") return card._status;
    return [];
  };
  await card._refresh();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(card._fetchedAt, Date.now());
  assert.equal(card._detail.imageUrl, freshPhoto);
  assert.deepEqual(card._detail.recipeInstructions[0].imageUrls, [freshPhoto]);
  assert.equal(card._detail.name, "Soup, edited here", "only the photo URLs change");
});

test("an open dialog renews its photos before they expire, also when the list was fetched later", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const cards = loadCards();
  const card = makeCard(cards);
  let fetches = 0;
  card._refresh = () => fetches++;
  card._didLoad = true;
  // The list was fetched 10 minutes ago, the open recipe 100 minutes ago.
  card._fetchedAt = Date.now() - 10 * MINUTE;
  card._detail = { slug: "soup", imageUrl: signed(at(Date.now() + 20 * MINUTE)) };
  const hass = { language: "en", callWS: async () => ({}) };

  card._modal = "";
  card.hass = hass;
  assert.equal(fetches, 0, "a closed dialog's photos are not renewed");

  card._modal = "recipe";
  card.hass = hass;
  assert.equal(fetches, 1);
});
