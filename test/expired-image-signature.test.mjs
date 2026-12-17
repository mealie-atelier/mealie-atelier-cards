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
