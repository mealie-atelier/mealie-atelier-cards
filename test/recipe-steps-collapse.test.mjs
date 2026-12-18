import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadCards, makeCard } from "./support/card-harness.mjs";

const recipe = {
  slug: "curry",
  name: "Curry",
  recipeServings: 2,
  recipeIngredient: [],
  recipeInstructions: [
    { text: "Heat the oil" },
    { text: "**Zwiebeln** [schneiden](https://x)\nSecond line" },
    {
      text: "Simmer",
      imageUrls: ["/api/image/a.jpg"],
    },
    { text: "Serve" },
  ],
};

function setup(cards = loadCards()) {
  const card = makeCard(cards, { hass: { language: "en", callWS: async () => ({}) } });
  card._render = () => {};
  card._detail = structuredClone(recipe);
  card._modal = "recipe";
  return { card, cards };
}
const rowOf = (html, i) => {
  const start = html.indexOf(`<div class="recipe-step-row" role="listitem" data-step="${i}">`);
  assert.ok(start >= 0, `row ${i}`);
  const next = html.indexOf('<div class="recipe-step-row"', start + 1);
  return html.slice(start, next < 0 ? undefined : next);
};
const click = (card, action, value, { link = false } = {}) => {
  const el = { dataset: { action, value: String(value) } };
  return card._handleClick({
    target: { closest: (sel) => (sel === "a[href]" ? (link ? {} : null) : el) },
    preventDefault() {},
  });
};

test("a tap on an open step marks it done and folds it to its plain first line", async () => {
  const { card } = setup();
  await click(card, "step-check", 1);
  const row = rowOf(card._modalHtml(), 1);
  assert.match(row, /class="step is-done is-collapsed"/);
  assert.match(row, /<span class="step-line">Zwiebeln schneiden<\/span>/);
  assert.doesNotMatch(row, /step-photos|step-text/);
  assert.match(row, /data-action="step-done"[^>]*aria-pressed="true"/);
  const peek = row.match(
    /class="step-peek icon-btn"[^>]*aria-expanded="false" aria-controls="(step-copy-1)"/,
  );
  assert.ok(peek);
  assert.match(row, /<span class="step-copy" id="step-copy-1">/);
});

test("a folded step with photos drops them until it is expanded", async () => {
  const { card } = setup();
  await click(card, "step-check", 2);
  assert.doesNotMatch(rowOf(card._modalHtml(), 2), /step-photo/);
  await click(card, "step-check", 2);
  assert.match(rowOf(card._modalHtml(), 2), /step-photo/);
});

test("tapping again expands the done step and a third tap folds it", async () => {
  const { card } = setup();
  await click(card, "step-check", 1);
  await click(card, "step-check", 1);
  let row = rowOf(card._modalHtml(), 1);
  assert.match(row, /class="step is-done"/);
  assert.match(row, /aria-expanded="true"/);
  assert.match(row, /step-text/);
  await click(card, "step-check", 1);
  row = rowOf(card._modalHtml(), 1);
  assert.match(row, /is-collapsed/);
  assert.ok(card._checkedSteps.has(1));
});

test("the number button unticks a done step expanded and ticks an open step folded", async () => {
  const { card } = setup();
  await click(card, "step-done", 0);
  assert.match(rowOf(card._modalHtml(), 0), /is-done is-collapsed/);
  await click(card, "step-done", 0);
  const row = rowOf(card._modalHtml(), 0);
  assert.doesNotMatch(row, /is-done|is-collapsed/);
  assert.match(row, /aria-pressed="false"/);
  assert.match(row, /step-text/);
});

test("the chevron toggles the expansion of a done step only", async () => {
  const { card } = setup();
  await click(card, "step-peek", 0);
  assert.equal(card._peekSteps.has(0), false);
  await click(card, "step-done", 0);
  await click(card, "step-peek", 0);
  assert.match(rowOf(card._modalHtml(), 0), /class="step is-done"/);
  await click(card, "step-peek", 0);
  assert.match(rowOf(card._modalHtml(), 0), /is-collapsed/);
});

test("the current step is the first open one, and only while a step is done", async () => {
  const { card } = setup();
  assert.doesNotMatch(card._modalHtml(), /is-current/);
  await click(card, "step-done", 0);
  await click(card, "step-done", 1);
  const html = card._modalHtml();
  assert.equal(html.match(/is-current/g).length, 1);
  assert.match(rowOf(html, 2), /is-current/);
  assert.doesNotMatch(rowOf(html, 3), /is-current/);
});

test("a tap on a link inside an expanded step changes nothing", async () => {
  const { card } = setup();
  await click(card, "step-check", 1);
  await click(card, "step-check", 1);
  await click(card, "step-check", 1, { link: true });
  assert.ok(card._peekSteps.has(1));
  assert.ok(card._checkedSteps.has(1));
});

test("selecting step text does not fold the step", async () => {
  const { card } = setup(
    loadCards({ globals: { getSelection: () => ({ toString: () => "Heat" }) } }),
  );
  await click(card, "step-check", 0);
  assert.equal(card._checkedSteps.has(0), false);
});

test("opening another recipe clears the expanded steps and the resume entry keeps the done ones", async () => {
  const { card, cards } = setup();
  card._recipeResumeTried = true;
  card._ws = async () => structuredClone(recipe);
  card._loadFeedback = async () => {};
  card._render = function () {
    this._recipeRemember();
  };
  await card._openRecipe("curry");
  await click(card, "step-check", 1);
  await click(card, "step-check", 1);
  const saved = JSON.parse(cards.storage.get("mealie-atelier:open-recipe"));
  assert.deepEqual(saved.steps, [1]);
  assert.equal(JSON.stringify(saved).includes("peek"), false);
  await card._openRecipe("curry");
  assert.equal(card._peekSteps.size, 0);
  assert.equal(card._checkedSteps.size, 0);
});

test("the step anchor moves the scroller by the row shift divided by the display scale", () => {
  const { card } = setup(
    loadCards({ globals: { getComputedStyle: () => ({ overflowY: "auto" }) } }),
  );
  const scroller = {
    scrollTop: 500,
    scrollHeight: 2000,
    clientHeight: 600,
    getBoundingClientRect: () => ({ top: 0, bottom: 600, height: 600 }),
  };
  const tops = [400, 160];
  const row = {
    parentElement: scroller,
    getBoundingClientRect: () => ({ top: tops.shift(), bottom: 300, height: 100 }),
  };
  scroller.parentElement = card.shadowRoot;
  card.shadowRoot.querySelector = (sel) => (sel.includes('data-step="1"') ? row : null);
  card._zoomScale = 1.3;
  card._keepStepAnchor(1, () => {}, null);
  assert.equal(scroller.scrollTop, 500 - 240 / 1.3);
});

test("the anchor scrolls a row into view only when the scroller clamped", () => {
  const { card } = setup(
    loadCards({ globals: { getComputedStyle: () => ({ overflowY: "auto" }) } }),
  );
  const make = (max) => {
    let top = 1270;
    const scroller = {
      scrollHeight: 2000,
      clientHeight: 300,
      getBoundingClientRect: () => ({ top: 0, bottom: 300, height: 300 }),
      get scrollTop() {
        return top;
      },
      set scrollTop(v) {
        top = Math.min(max, Math.max(0, v));
      },
    };
    scroller.parentElement = card.shadowRoot;
    const tops = [100, 140];
    const calls = [];
    const row = {
      parentElement: scroller,
      getBoundingClientRect: () => ({
        top: tops.length ? tops.shift() : 100,
        bottom: 360,
        height: 260,
      }),
      scrollIntoView: (opts) => calls.push(opts),
    };
    card.shadowRoot.querySelector = (sel) => (sel.includes('data-step="0"') ? row : null);
    card._zoomScale = 1;
    card._keepStepAnchor(0, () => {}, null);
    return { scroller, calls };
  };
  const free = make(1700);
  assert.equal(free.scroller.scrollTop, 1310);
  assert.equal(free.calls.length, 0, "an expanded row that sticks out below keeps its top");
  const end = make(1280);
  assert.equal(end.scroller.scrollTop, 1280);
  assert.equal(end.calls.length, 1, "a clamped scroller still brings the row into view");
});

test("an unclamped scroller is left alone when the row did not move", () => {
  const { card } = setup(
    loadCards({ globals: { getComputedStyle: () => ({ overflowY: "auto" }) } }),
  );
  const scroller = {
    scrollTop: 90,
    scrollHeight: 2000,
    clientHeight: 600,
    parentElement: card.shadowRoot,
  };
  const row = { parentElement: scroller, getBoundingClientRect: () => ({ top: 200 }) };
  card.shadowRoot.querySelector = () => row;
  card._keepStepAnchor(0, () => {}, null);
  assert.equal(scroller.scrollTop, 90);
});

test("the anchor gives focus back to the activated button without scrolling", () => {
  const { card } = setup();
  const calls = [];
  const button = { focus: (opts) => calls.push(opts) };
  card.shadowRoot.querySelector = (sel) => (sel.startsWith("[data-action") ? button : null);
  card._keepStepAnchor(0, () => {}, '[data-action="step-done"][data-value="0"]');
  assert.equal(JSON.stringify(calls), '[{"preventScroll":true}]');
});

test("the print document keeps link targets while the step line drops them", () => {
  const { buildPrintDocument } = loadCards();
  const html = buildPrintDocument("recipe", {
    recipe: { name: "Curry", recipeInstructions: [{ text: "Cut [onions](https://x.y/z)" }] },
    translate: (key) => key,
    locale: "en",
  });
  assert.match(html, /Cut onions \(https:\/\/x\.y\/z\)/);
});

test("a step summary is preferred for the folded line", async () => {
  const { card } = setup();
  card._detail.recipeInstructions = [{ summary: "**Prep** it", text: "Long text" }];
  await click(card, "step-check", 0);
  assert.match(rowOf(card._modalHtml(), 0), /<span class="step-line">Prep it<\/span>/);
});

/** A card whose rows sit at the given tops inside one scroller; returns what the scroller was told. */
function scrolling({ tops, calm = false, strip = true, rowHeight = 100 }) {
  const { card } = setup(
    loadCards({
      globals: {
        getComputedStyle: () => ({ overflowY: "auto" }),
        matchMedia: (q) => ({ matches: calm && q.includes("reduced-motion") }),
      },
    }),
  );
  const calls = [];
  const scroller = {
    scrollTop: 300,
    scrollHeight: 3000,
    clientHeight: 600,
    parentElement: card.shadowRoot,
    getBoundingClientRect: () => ({ top: 0, bottom: 600, height: 600 }),
    scrollTo: (o) => calls.push(o),
  };
  const row = (i) => ({
    parentElement: scroller,
    getBoundingClientRect: () => ({
      top: tops[i],
      bottom: tops[i] + rowHeight,
      height: rowHeight,
    }),
  });
  card.shadowRoot.querySelector = (sel) => {
    const m = sel.match(/data-step="(\d+)"/);
    if (m) return row(Number(m[1]));
    if (sel === ".modal > .modal-bar-title")
      return strip ? { getBoundingClientRect: () => ({ bottom: 60 }) } : null;
    return null;
  };
  card._zoomScale = 1;
  return { card, scroller, calls };
}

test("folding a step scrolls the next open step under the sticky bar, smoothly", async () => {
  const { card, calls } = scrolling({ tops: { 1: 100, 2: 900 } });
  card._checkedSteps.add(0);
  await click(card, "step-check", 1);
  assert.equal(JSON.stringify(calls), '[{"top":1132,"behavior":"smooth"}]');
});

test("the scroll target is divided by the display scale", async () => {
  const { card, calls } = scrolling({ tops: { 1: 100, 2: 900 } });
  card._zoomScale = 2;
  await click(card, "step-check", 1);
  assert.equal(calls[0].top, 300 + (900 - 68) / 2);
});

test("reduced motion jumps instead of animating", async () => {
  const { card, scroller, calls } = scrolling({ tops: { 1: 100, 2: 900 }, calm: true });
  await click(card, "step-check", 1);
  assert.equal(calls.length, 0);
  assert.equal(scroller.scrollTop, 300 + 900 - 68);
});

test("no scroll for peek, untick, a step already in view, or when no open step is left", async () => {
  const far = { 1: 100, 2: 900, 3: 900 };
  let ctx = scrolling({ tops: far });
  ctx.card._checkedSteps.add(1);
  await click(ctx.card, "step-peek", 1);
  await click(ctx.card, "step-done", 1);
  assert.equal(ctx.calls.length, 0, "peek and untick stay put");
  ctx = scrolling({ tops: { 1: 100, 2: 200 } });
  await click(ctx.card, "step-check", 1);
  assert.equal(ctx.calls.length, 0, "the next step is fully visible already");
  ctx = scrolling({ tops: far });
  for (const k of [0, 2, 3]) ctx.card._checkedSteps.add(k);
  await click(ctx.card, "step-check", 1);
  assert.equal(ctx.calls.length, 0, "nothing is left to read");
});

test("a re-render with a dialog open never scrolls the page behind it", () => {
  const cards = loadCards();
  const scrolled = [];
  cards.document.scrollingElement = { scrollBy: (x, y) => scrolled.push([x, y]) };
  const card = makeCard(cards);
  const queue = [120, -742];
  card.getBoundingClientRect = () => ({ top: queue.shift() });
  card._applyDisplayScale = () => false;
  card._modal = "recipe";
  card._detail = structuredClone(recipe);
  const root = card.shadowRoot;
  const query = root.querySelector;
  root.querySelector = (s) => (s === "ha-card" ? { replaceWith() {} } : query(s));
  card._render();
  assert.deepEqual(scrolled, []);
});

test("a re-render lets Home Assistant's ha-card lay out before the dialog scroll is restored", () => {
  // ha-card is a Lit element: its slot renders in a microtask, and until then the dialog inside has no
  // layout, so scrollTop = n is clamped to 0 (folding a step jumped the dialog to the top).
  const cards = loadCards();
  const card = makeCard(cards);
  card._applyDisplayScale = () => false;
  card.getBoundingClientRect = () => ({ top: 0 });
  card._detail = structuredClone(recipe);
  card._modal = "recipe";
  card._render();
  let laidOut = false;
  const fresh = {
    performUpdate() {
      laidOut = true;
    },
  };
  cards.document.createElement = () => ({
    set innerHTML(value) {
      cards.document.markup = value;
    },
    content: { firstElementChild: fresh },
  });
  let scrollTop = 605;
  const modal = {
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(value) {
      scrollTop = laidOut ? value : 0;
    },
    scrollLeft: 0,
    classList: { contains: () => false },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const root = card.shadowRoot;
  const query = root.querySelector;
  root.querySelector = (selector) =>
    selector === "ha-card"
      ? { replaceWith() {} }
      : selector === ".modal" || selector === ".modal > .modal-content"
        ? modal
        : query(selector);
  card._render();
  assert.equal(laidOut, true);
  assert.equal(scrollTop, 605);
});
