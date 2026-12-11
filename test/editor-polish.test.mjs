import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCards, makeCard } from "./support/card-harness.mjs";
import { findChrome } from "./support/chrome.mjs";

const PREVIEW = {
  slug: "r",
  recipe_id: "id-1",
  expected_hash: "h".repeat(64),
  servings: 2,
  rows: [
    {
      reference_id: "ref-1",
      quantity: 2,
      unit: { id: "u-1", name: "Gram", abbreviation: "g" },
      food: { id: "f-1", name: "Olivenöl" },
      note: "",
      original_text: "2 g Olivenöl",
      display: "2 g Olivenöl",
      title: "",
    },
  ],
};
const ADMIN = {
  permissions: { can_read: true, can_write: true, can_admin: true },
  features: { structured_ingredients: true },
  limits: {},
  can_write: true,
  can_manage: true,
  can_edit_ingredients: true,
};

class FakeFormData {
  entries() {
    return Object.entries({ name: "R", description: "", servings: "2" });
  }
}

async function editor(callWS = async () => ({ items: [] }), language = "de") {
  const cards = loadCards({ globals: { crypto: webcrypto, FormData: FakeFormData } });
  const card = makeCard(cards, {
    hass: {
      language,
      callWS: async (m) =>
        m.type.endsWith("ingredients_get") ? structuredClone(PREVIEW) : callWS(m),
    },
    permissions: ADMIN,
  });
  card._detail = { slug: "r", name: "R", recipeServings: 2, recipeInstructions: [] };
  card._modal = "edit";
  card._editorOpen();
  await card._editorLoad();
  return card;
}

test("blur auto-pick rewrites the input to the item name even when it was already chosen", async () => {
  const card = await editor();
  const input = { value: "oLIVENöL" };
  card.shadowRoot.querySelector = (sel) =>
    sel === '[data-ed-input="food"][data-ed-row="0"]' ? input : null;
  const row = card._ed.rows[0];
  row.foodText = "oLIVENöL";
  await card._editorSettle(row, "food");
  assert.equal(row.foodText, "Olivenöl");
  assert.equal(input.value, "Olivenöl");
});

test("leaving a food field within the typing delay never opens the option list afterwards", async () => {
  const searches = [];
  const card = await editor(async (m) => {
    searches.push(m);
    return { items: [] };
  });
  const box = { contains: () => false };
  const target = {
    dataset: { edInput: "food", edRow: "0" },
    value: "Sternanis",
    closest: () => box,
  };
  card._editorInput({ target });
  card._editorFocusEvent({ type: "focusout", target, relatedTarget: null });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(card._ed.combo, null);
  assert.equal(searches.length, 0);
});

test("a search answer that arrives after blur does not reopen the option list", async () => {
  let answer;
  const card = await editor(() => new Promise((resolve) => (answer = resolve)));
  card._editorComboOpen("food", 0, "Stern");
  const target = { dataset: { edInput: "food" }, closest: () => ({ contains: () => false }) };
  card._editorFocusEvent({ type: "focusout", target, relatedTarget: null });
  answer({ items: [{ id: "x", name: "Sternanis" }] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(card._ed.combo, null);
});

test("the footer Save is aria-busy while saving and clears it afterwards", async () => {
  const card = await editor();
  const attrs = {};
  const seen = [];
  const btn = {
    disabled: false,
    innerHTML: "",
    setAttribute: (k, v) => (attrs[k] = v),
    removeAttribute: (k) => delete attrs[k],
  };
  const form = {
    dataset: { form: "edit" },
    querySelectorAll: () => [],
    querySelector: (sel) => (sel === 'button[type="submit"]' ? btn : { value: "2" }),
  };
  card._editorSubmit = async () => {
    seen.push(attrs["aria-busy"]);
    return false;
  };
  await card._handleSubmit({ target: { closest: () => form }, preventDefault() {} });
  assert.deepEqual(seen, ["true"]);
  assert.equal("aria-busy" in attrs, false);
  assert.equal(btn.disabled, false);
});

const css = [
  "foundation",
  "editorial",
  "kitchen",
  "motion",
  "adaptive",
  "tokens",
  "layout",
  "components",
  "controls",
  "polish",
  "control-refinement",
  "recipe-editor",
  "mobile-forms",
  "corners",
]
  .map((name) => readFileSync(new URL(`../src/design-system/${name}.css`, import.meta.url), "utf8"))
  .join("\n");

const MEASURE = `<script>
document.fonts.ready.then(() => {
  const root = document.getElementById("host").shadowRoot;
  const q = (sel) => root.querySelector(sel);
  const r = (sel) => { const b = q(sel).getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
  const out = document.createElement("pre");
  out.id = "out";
  out.textContent = JSON.stringify({ row: r(".ed-row"), fields: r(".ed-fields"), original: r(".ed-original"), error: r(".ed-error"), actions: r(".ed-row-actions"), errorScroll: [q(".ed-error").scrollWidth, q(".ed-error").clientWidth] });
  document.body.append(out);
});
</script>`;
const overlap = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

for (const theme of ["dark", "light"])
  test(`a row with an original line and an error lays out without overlap (${theme})`, async (t) => {
    const chrome = findChrome();
    if (!chrome) return t.skip("no headless Chromium available");
    const card = await editor();
    const row = card._ed.rows[0];
    row.quantityText = "abc";
    row.quantityError = true;
    // A real shadow root, like the card: the tokens and the container query live on :host.
    const markup = `<style>${css}</style><div class="atelier ${theme}"><div class="ed-rows">${card._editorRowHtml(row, 0)}</div></div>`;
    const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0}</style><div id="host"></div>
      <script type="text/html" id="tpl">${markup.replaceAll("</script", "<\\/script")}</script>
      <script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = document.getElementById("tpl").textContent;</script>${MEASURE}`;
    const dir = mkdtempSync(join(tmpdir(), "atelier-edrow-"));
    try {
      writeFileSync(join(dir, "row.html"), html);
      for (const width of [390, 768, 1024, 1440]) {
        const dom = execFileSync(
          chrome,
          [
            "--no-sandbox",
            "--allow-file-access-from-files",
            "--hide-scrollbars",
            "--virtual-time-budget=4000",
            `--window-size=${width},900`,
            "--dump-dom",
            `file://${join(dir, "row.html")}`,
          ],
          { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60000 },
        );
        const raw = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)?.[1];
        assert.ok(raw, `${width}: measured`);
        const m = JSON.parse(raw.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
        const at = `${theme} ${width}`;
        assert.ok(m.error.b > m.error.t, `${at}: the error is visible`);
        for (const [a, b] of [
          ["error", "original"],
          ["error", "actions"],
          ["error", "fields"],
          ["original", "actions"],
          ["original", "fields"],
          ["actions", "fields"],
        ])
          assert.equal(overlap(m[a], m[b]), false, `${at}: ${a} overlaps ${b}`);
        assert.ok(m.error.r <= m.row.r + 0.5 && m.error.l >= m.row.l, `${at}: error inside row`);
        assert.ok(m.errorScroll[0] <= m.errorScroll[1], `${at}: error text is not clipped`);
        if (width > 760) {
          assert.ok(m.actions.t < m.original.t, `${at}: actions stay in the first row`);
          assert.ok(m.actions.l >= m.fields.r, `${at}: actions sit in their own column`);
          assert.ok(m.actions.r <= m.row.r, `${at}: actions inside row`);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
