import test from "node:test";
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadCards, makeCard } from "./support/card-harness.mjs";

const plain = (value) => JSON.parse(JSON.stringify(value));
const FEATURES = { structured_ingredients: true, uploads: true };
const LIMITS = { upload_max_bytes: 10485760, upload_chunk_bytes: 262144 };
const ADMIN = {
  permissions: { can_read: true, can_write: true, can_admin: true },
  features: FEATURES,
  limits: LIMITS,
  can_write: true,
  can_manage: true,
  can_edit_ingredients: true,
};
const PREVIEW = {
  slug: "gnocchi",
  recipe_id: "recipe-42",
  expected_hash: "h".repeat(64),
  servings: 2,
  rows: [
    {
      reference_id: "ref-1",
      quantity: 300,
      unit: { id: "unit-1", name: "Gram", abbreviation: "g" },
      food: { id: "food-1", name: "Gnocchi" },
      note: "",
      original_text: "300 g Gnocchi",
      display: "300 g Gnocchi",
      title: "",
    },
    {
      reference_id: "ref-2",
      quantity: 1.5,
      unit: null,
      food: { id: "food-2", name: "Salt" },
      note: "fine",
      original_text: "",
      display: "",
      title: "",
    },
  ],
};
const RECIPE = {
  id: "recipe-42",
  slug: "gnocchi",
  name: "Gnocchi",
  description: "",
  image: "tok",
  imageUrl: "/api/image/recipe-42",
  recipeServings: 2,
  recipeIngredient: [],
  recipeInstructions: [
    { id: "step-a", text: "Boil", imageUrls: ["/api/recipe-asset/recipe-42/pic-1.png"] },
    { id: "step-b", text: "Serve", imageUrls: [] },
  ],
};

function editor({ callWS, permissions = ADMIN, language = "en" } = {}) {
  const calls = [];
  const handler = async (message) => {
    calls.push(message);
    if (callWS) return callWS(message);
    if (message.type === "mealie_atelier/ingredients_get") return structuredClone(PREVIEW);
    return {};
  };
  const cards = loadCards({ globals: { crypto: webcrypto, btoa } });
  const card = makeCard(cards, { hass: { language, callWS: handler }, permissions });
  card._detail = structuredClone(RECIPE);
  card._modal = "edit";
  return { cards, card, calls };
}
const types = (calls) => calls.map((c) => c.type.replace("mealie_atelier/", ""));
function fileOf(bytes) {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  return {
    size: bytes.length,
    slice: (from, to) => ({ arrayBuffer: async () => buffer.slice(from, to) }),
    arrayBuffer: async () => buffer,
  };
}
const pngFile = (size) => {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (let i = 8; i < size; i++) bytes[i] = i % 251;
  return { bytes, file: fileOf(bytes) };
};

test("quantity parser accepts decimals, mixed numbers and vulgar fractions", () => {
  const { card } = editor();
  const parse = (text) => plain(card._editorParseQuantity(text));
  assert.deepEqual(parse("1,5"), { ok: true, value: 1.5 });
  assert.deepEqual(parse("1.5"), { ok: true, value: 1.5 });
  assert.deepEqual(parse("1 1/2"), { ok: true, value: 1.5 });
  assert.deepEqual(parse("½"), { ok: true, value: 0.5 });
  assert.deepEqual(parse("1½"), { ok: true, value: 1.5 });
  assert.deepEqual(parse("3/4"), { ok: true, value: 0.75 });
  assert.deepEqual(parse("  "), { ok: true, value: null });
  for (const bad of ["abc", "1/0", "-2", "1..5", "2000000", "1 1/", "½½"])
    assert.equal(parse(bad).ok, false, bad);
});

test("draft rows become request rows: reference ids kept, removed rows absent, new rows null", async () => {
  const { card } = editor();
  card._editorOpen();
  await card._editorLoad();
  const state = card._ed;
  state.rows.splice(1, 1); // remove ref-2
  state.rows[0].quantityText = "250";
  state.rows[0].note = "soft";
  state.rows.push(card._editorRowFromServer({ reference_id: null, quantity: null }));
  state.rows[1].quantityText = "2 1/2";
  state.rows[1].food = { id: "food-3", name: "Basil" };
  state.rows[1].unit = { id: "unit-2", name: "Bunch", abbreviation: "" };
  const { rows, invalid } = card._editorRequestRows();
  assert.equal(invalid, -1);
  assert.deepEqual(plain(rows), [
    {
      reference_id: "ref-1",
      quantity: 250,
      unit_id: "unit-1",
      food_id: "food-1",
      note: "soft",
      original_text: "300 g Gnocchi",
    },
    {
      reference_id: null,
      quantity: 2.5,
      unit_id: "unit-2",
      food_id: "food-3",
      note: "",
      original_text: "",
    },
  ]);
  assert.deepEqual(plain(card._editorDiff()), { changed: 1, added: 1, removed: 1 });
});

test("an untouched row keeps its stored amount exactly, an edited one sends the typed value", async () => {
  const { card } = editor();
  card._editorOpen();
  await card._editorLoad();
  const state = card._ed;
  state.rows[0] = card._editorRowFromServer({ ...PREVIEW.rows[0], quantity: 1 / 3 });
  state.rows[1].quantityText = "4";
  const { rows } = card._editorRequestRows();
  assert.equal(state.rows[0].quantityText, "0.3333");
  assert.equal(rows[0].quantity, 1 / 3);
  assert.equal(rows[1].quantity, 4);
  state.rows[0].quantityText = "0.5";
  assert.equal(card._editorRequestRows().rows[0].quantity, 0.5);
});

test("invalid quantity and unlinked rows without text are flagged and block the request", async () => {
  const { card } = editor();
  card._editorOpen();
  await card._editorLoad();
  card._ed.rows[0].quantityText = "lots";
  card._ed.rows.push(card._editorRowFromServer({ reference_id: null, quantity: 1 }));
  const { invalid } = card._editorRequestRows();
  assert.equal(invalid, 0);
  assert.equal(card._ed.rows[0].quantityError, true);
  assert.equal(card._ed.rows[2].textError, true);
  card._ed.rows[0].quantityText = "300";
  assert.equal(card._editorRequestRows().invalid, 2);
});

test("servings preview scales the display only and never changes the request", async () => {
  const { card } = editor();
  card._editorOpen();
  await card._editorLoad();
  const before = plain(card._editorRequestRows().rows);
  assert.equal(card._editorScaled(card._ed.rows[1]), "");
  card._ed.preview = 4;
  assert.equal(card._editorScaled(card._ed.rows[0]), "600");
  assert.equal(card._editorScaled(card._ed.rows[1]), "3");
  assert.deepEqual(plain(card._editorRequestRows().rows), before);
  assert.equal(card._ed.rows[0].quantityText, "300");
  card._editorInput({ target: { dataset: { edInput: "servings" }, value: "6" } });
  assert.equal(card._ed.preview, 6);
});

/** An editor card whose dialog saves are observable: no real refresh, flashes are collected. */
function savingEditor(callWS, opts = {}) {
  const made = editor({
    ...opts,
    callWS: async (message) => {
      if (message.type.endsWith("ingredients_get")) return structuredClone(PREVIEW);
      return callWS(message);
    },
  });
  made.flashes = [];
  made.card._flash = (text, kind = "status") => made.flashes.push({ text, kind });
  made.card._refresh = async () => {};
  return made;
}
const savedOk = (message) => {
  if (message.type.endsWith("ingredients_save"))
    return { saved: true, backup_id: "b-1", expected_hash: "n".repeat(64), recipe: RECIPE };
  return structuredClone(RECIPE);
};
const BASICS = { payload: { slug: "gnocchi", name: "Potato Gnocchi" }, basicsChanged: true };

test("one Save writes the ingredient rows first, then the basics, and closes with Saved", async () => {
  const { card, calls, flashes } = savingEditor(savedOk);
  card._editorOpen();
  await card._editorLoad();
  calls.length = 0;
  card._ed.rows[0].quantityText = "100";
  assert.equal(await card._editorSubmit(BASICS), true);
  assert.deepEqual(types(calls), ["ingredients_save", "ingredients_get", "mutate"]);
  const save = calls[0];
  assert.equal(save.slug, "gnocchi");
  assert.equal(save.expected_hash, PREVIEW.expected_hash);
  assert.equal(save.rows[0].quantity, 100);
  assert.deepEqual(plain(calls[2].payload), { slug: "gnocchi", name: "Potato Gnocchi" });
  assert.equal(card._ed.lastBackup.id, "b-1");
  assert.equal(card._modal, null);
  assert.deepEqual(flashes, [{ text: "Saved", kind: "status" }]);
});

test("steps sent after an ingredient save carry the new step ids Mealie assigned", async () => {
  const fresh = {
    ...structuredClone(RECIPE),
    recipeInstructions: [
      { id: "step-a2", text: "Boil", imageUrls: [] },
      { id: "step-b2", text: "Serve", imageUrls: [] },
    ],
  };
  const { card, calls } = savingEditor((message) => {
    if (message.type.endsWith("ingredients_save"))
      return { saved: true, backup_id: "b-1", expected_hash: "n".repeat(64), recipe: fresh };
    return structuredClone(fresh);
  });
  card._detail = structuredClone(RECIPE);
  card._editorOpen();
  await card._editorLoad();
  calls.length = 0;
  card._ed.rows[0].quantityText = "100";
  const payload = {
    slug: "gnocchi",
    instructions: [
      { id: "step-b", text: "Serve hot" },
      { id: "step-a", text: "Boil" },
      { id: "", text: "Enjoy" },
    ],
  };
  assert.equal(await card._editorSubmit({ payload, stepsChanged: true }), true);
  const update = calls.find((call) => call.type.endsWith("mutate"));
  assert.deepEqual(plain(update.payload.instructions), [
    { id: "step-b2", text: "Serve hot" },
    { id: "step-a2", text: "Boil" },
    { id: "", text: "Enjoy" },
  ]);
});

test("a retry after ingredients were saved never sends the rows again", async () => {
  let fail = true;
  const { card, calls, flashes } = savingEditor((message) => {
    if (message.type.endsWith("mutate") && fail) throw new Error("boom");
    return savedOk(message);
  });
  card._editorOpen();
  await card._editorLoad();
  card._ed.rows[0].quantityText = "100";
  assert.equal(await card._editorSubmit(BASICS), false);
  assert.equal(card._modal, "edit", "the dialog stays open");
  assert.match(card._ed.error, /^The ingredients are saved, the rest is not: /);
  assert.match(card._toast, /ingredients are saved/);
  assert.equal(flashes.length, 0, "never Saved");
  fail = false;
  calls.length = 0;
  assert.equal(await card._editorSubmit(BASICS), true);
  assert.deepEqual(types(calls), ["mutate"]);
});

test("rows stay out of the retry even when the reload after the save fails", async () => {
  let failing = false;
  const { card, calls } = savingEditor(savedOk);
  const ws = card._hass.callWS;
  card._hass.callWS = async (message) => {
    if (message.type.endsWith("ingredients_get") && failing) throw new Error("offline");
    return ws(message);
  };
  card._editorOpen();
  await card._editorLoad();
  card._ed.rows[0].quantityText = "100";
  failing = true;
  calls.length = 0;
  await card._editorSubmit({ payload: {}, basicsChanged: false });
  assert.equal(card._modal, null);
  assert.deepEqual(plain(card._editorDiff()), { changed: 0, added: 0, removed: 0 });
});

test("a recipe_changed answer keeps the dialog open with the reload notice and sends nothing else", async () => {
  const { card, calls, flashes } = savingEditor((message) => {
    if (message.type.endsWith("ingredients_save"))
      throw Object.assign(new Error("changed"), { code: "recipe_changed" });
    return structuredClone(RECIPE);
  });
  card._editorOpen();
  await card._editorLoad();
  card._ed.rows[0].quantityText = "7";
  assert.equal(await card._editorSubmit(BASICS), false);
  assert.equal(card._modal, "edit");
  assert.equal(card._ed.conflict, true);
  assert.equal(card._ed.rows[0].quantityText, "7");
  assert.match(card._editorIngredientsHtml(), /changed elsewhere/);
  assert.equal(types(calls).includes("mutate"), false);
  assert.equal(flashes.length, 0);
  await card._editorReloadFresh();
  assert.equal(card._ed.rows[0].quantityText, "300");
  assert.equal(card._ed.conflict, false);
  assert.ok(types(calls).includes("recipe"));
});

test("any other ingredient error keeps the dialog open, shows the error and never says Saved", async () => {
  const { card, calls, flashes } = savingEditor((message) => {
    if (message.type.endsWith("ingredients_save"))
      throw Object.assign(new Error("Mealie said no"), { code: "mealie_error" });
    return structuredClone(RECIPE);
  });
  card._editorOpen();
  await card._editorLoad();
  card._ed.rows[0].quantityText = "7";
  assert.equal(await card._editorSubmit(BASICS), false);
  assert.equal(card._modal, "edit");
  assert.ok(card._ed.error);
  assert.equal(card._toastKind, "error");
  assert.equal(types(calls).includes("mutate"), false);
  assert.equal(flashes.length, 0);
  assert.equal(card._ed.saving, false);
});

test("an invalid ingredient row blocks the whole save and nothing is sent", async () => {
  const { card, calls } = savingEditor(savedOk);
  card._editorOpen();
  await card._editorLoad();
  calls.length = 0;
  card._ed.rows[0].quantityText = "lots";
  assert.equal(await card._editorSubmit(BASICS), false);
  assert.deepEqual(calls, []);
  assert.equal(card._modal, "edit");
  assert.equal(card._ed.rows[0].quantityError, true);
});

test("a refused write re-reads the status so stale permissions are recovered", async () => {
  for (const failing of ["mutate", "ingredients_save"]) {
    const { card, calls } = savingEditor((message) => {
      if (message.type.endsWith(failing))
        throw Object.assign(new Error("no"), { code: "write_not_permitted" });
      return structuredClone(RECIPE);
    });
    card._editorOpen();
    await card._editorLoad();
    if (failing === "ingredients_save") card._ed.rows[0].quantityText = "7";
    calls.length = 0;
    assert.equal(await card._editorSubmit(BASICS), false);
    assert.equal(card._modal, "edit");
    assert.ok(
      types(calls).some((type) => type.endsWith("status")),
      failing,
    );
  }
});

/** Replaces the shadow root lookup with stub inputs that record focus and scroll calls. */
function stubInputs(card, { messageHidden = false } = {}) {
  const log = [];
  card.shadowRoot.querySelector = (selector) => ({
    hidden: messageHidden && selector.startsWith("[data-ed-error"),
    scrollIntoView: () => log.push(["scroll", selector]),
    focus: () => log.push(["focus", selector]),
  });
  return log;
}
const focused = (log) => log.filter(([kind]) => kind === "focus").map(([, selector]) => selector);

test("an invalid quantity scrolls to and focuses the quantity field of its row", async () => {
  const { card } = savingEditor(savedOk);
  card._editorOpen();
  await card._editorLoad();
  card._ed.rows[1].quantityText = "lots";
  const log = stubInputs(card);
  assert.equal(await card._editorSubmit(BASICS), false);
  assert.deepEqual(focused(log), ['[data-ed-input="quantity"][data-ed-row="1"]']);
  // The message is centred, not the field: on a phone it sits far below the first field.
  assert.deepEqual(
    log.filter(([kind]) => kind === "scroll").map(([, selector]) => selector),
    ['[data-ed-error="1"]'],
  );
  assert.equal(card._ed.saving, false, "the button is usable again");
});

test("an unpicked food scrolls to and focuses the food field", async () => {
  const { card } = savingEditor(savedOk);
  card._editorOpen();
  await card._editorLoad();
  card._ed.rows[1].foodText = "Basilikum";
  // Without a visible message the field itself is brought into view.
  const log = stubInputs(card, { messageHidden: true });
  assert.equal(await card._editorSubmit(BASICS), false);
  assert.deepEqual(focused(log), ['[data-ed-input="food"][data-ed-row="1"]']);
  assert.ok(log.some(([kind, selector]) => kind === "scroll" && /food.*row="1"/.test(selector)));
  assert.equal(card._ed.saving, false);
});

test("a row without any text scrolls to and focuses the note field", async () => {
  const { card } = savingEditor(savedOk);
  card._editorOpen();
  await card._editorLoad();
  const row = card._ed.rows[1];
  row.foodText = "";
  row.food = null;
  row.noteText = "";
  row.note = "";
  row.original_text = "";
  card._ed.rows[1].quantityText = "2";
  // Without a visible message the field itself is brought into view.
  const log = stubInputs(card, { messageHidden: true });
  assert.equal(await card._editorSubmit(BASICS), false);
  assert.equal(card._ed.rows[1].textError, true);
  assert.deepEqual(focused(log), ['[data-ed-input="note"][data-ed-row="1"]']);
  assert.ok(log.some(([kind, selector]) => kind === "scroll" && /note.*row="1"/.test(selector)));
});

test("the ingredient save has finished before the basics update starts", async () => {
  const events = [];
  const { card } = savingEditor(async (message) => {
    const type = message.type.replace("mealie_atelier/", "");
    events.push(`${type}:start`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    events.push(`${type}:end`);
    return savedOk(message);
  });
  card._editorOpen();
  await card._editorLoad();
  events.length = 0;
  card._ed.rows[0].quantityText = "100";
  assert.equal(await card._editorSubmit(BASICS), true);
  const saved = events.indexOf("ingredients_save:end");
  const mutated = events.indexOf("mutate:start");
  assert.ok(saved >= 0 && mutated >= 0, "both calls ran");
  assert.ok(saved < mutated, "ingredients first");
});

test("a failing basics update without an ingredient editor keeps the dialog open with the toast", async () => {
  const { card, calls, flashes } = savingEditor(
    (message) => {
      if (message.type.endsWith("mutate")) throw new Error("boom");
      return savedOk(message);
    },
    { permissions: { ...ADMIN, can_edit_ingredients: false } },
  );
  assert.equal(card._ed ?? null, null, "no editor state exists");
  assert.equal(await card._editorSubmit(BASICS), false);
  assert.equal(card._modal, "edit");
  assert.equal(card._toastKind, "error");
  assert.match(card._toast, /boom/);
  assert.equal(flashes.length, 0, "never Saved");
  assert.deepEqual(types(calls), ["mutate"]);
});

test("without any change the dialog closes with No changes and sends nothing", async () => {
  const { card, calls, flashes } = savingEditor(savedOk);
  card._editorOpen();
  await card._editorLoad();
  calls.length = 0;
  assert.equal(await card._editorSubmit({ payload: { slug: "gnocchi" } }), true);
  assert.deepEqual(calls, []);
  assert.equal(card._modal, null);
  assert.deepEqual(flashes, [{ text: "No changes", kind: "status" }]);
});

test("an unchanged answer to the basics update closes with No changes, not Saved", async () => {
  const { card, flashes } = savingEditor((message) =>
    message.type.endsWith("mutate") ? { ...RECIPE, unchanged: true } : savedOk(message),
  );
  card._editorOpen();
  await card._editorLoad();
  assert.equal(await card._editorSubmit(BASICS), true);
  assert.deepEqual(
    flashes.map((f) => f.text),
    ["No changes"],
  );
});

test("a touched but invalid-free editor still saves when only steps changed", async () => {
  const { card, calls, flashes } = savingEditor(savedOk);
  card._editorOpen();
  await card._editorLoad();
  calls.length = 0;
  const payload = { slug: "gnocchi", instructions: [{ id: "step-a", text: "Boil well" }] };
  assert.equal(await card._editorSubmit({ payload, stepsChanged: true }), true);
  assert.deepEqual(types(calls), ["mutate"]);
  assert.deepEqual(plain(calls[0].payload.instructions), payload.instructions);
  assert.deepEqual(
    flashes.map((f) => f.text),
    ["Saved"],
  );
});

test("a second Save while one is running is ignored", async () => {
  let release;
  const { card, calls } = savingEditor((message) =>
    message.type.endsWith("mutate")
      ? new Promise((resolve) => (release = () => resolve(structuredClone(RECIPE))))
      : savedOk(message),
  );
  card._editorOpen();
  await card._editorLoad();
  calls.length = 0;
  const first = card._editorSubmit(BASICS);
  assert.equal(await card._editorSubmit(BASICS), false);
  release();
  assert.equal(await first, true);
  assert.equal(types(calls).filter((x) => x === "mutate").length, 1);
});

test("typed food text that was not picked blocks the save and keeps the text", async () => {
  const { card, calls } = savingEditor(savedOk);
  card._editorOpen();
  await card._editorLoad();
  calls.length = 0;
  card._ed.rows[1].foodText = "Basilikum";
  assert.equal(await card._editorSubmit(BASICS), false);
  assert.deepEqual(calls, []);
  assert.equal(card._ed.rows[1].pickError, "food");
  assert.equal(card._ed.rows[1].foodText, "Basilikum");
  assert.equal(card._ed.rows[1].food.id, "food-2", "the old link is not touched");
  assert.match(
    card._editorRowHtml(card._ed.rows[1], 1),
    /Pick an ingredient from the list or create it\./,
  );
  card._ed.rows[0].unitText = "Kilo";
  card._ed.rows[1].foodText = "Salt";
  assert.equal(await card._editorSubmit(BASICS), false);
  assert.equal(card._ed.rows[0].pickError, "unit");
  assert.match(
    card._editorRowHtml(card._ed.rows[0], 0),
    /Pick a unit from the list or create it\./,
  );
});

test("leaving a combobox picks the one exact match regardless of case, otherwise marks the row", async () => {
  const items = {
    Basil: [{ id: "food-3", name: "Basil" }],
    pepper: [
      { id: "f-4", name: "Pepper" },
      { id: "f-5", name: "pepper" },
    ],
    Thyme: [{ id: "f-6", name: "Thyme leaves" }],
  };
  const { card } = savingEditor((message) => ({ items: items[message.search] || [] }));
  card._editorOpen();
  await card._editorLoad();
  const row = card._ed.rows[1];
  const settle = async (text) => {
    row.foodText = text;
    row.pickError = "";
    await card._editorSettle(row, "food");
  };
  await settle("Basil");
  assert.deepEqual(plain(row.food), { id: "food-3", name: "Basil" });
  assert.equal(row.pickError, "");
  row.food = { id: "food-2", name: "Salt" };
  await settle("pepper");
  assert.equal(row.pickError, "food", "two exact matches are ambiguous");
  assert.equal(row.foodText, "pepper");
  assert.equal(row.food.id, "food-2");
  await settle("Thyme");
  assert.equal(row.pickError, "food", "a partial match is no match");
  await settle("");
  assert.equal(row.food, null);
  assert.equal(row.pickError, "");
});

test("text that differs from the picked name only by case counts as picked", async () => {
  const { card, calls } = savingEditor(savedOk);
  card._editorOpen();
  await card._editorLoad();
  calls.length = 0;
  card._ed.rows[1].foodText = "salt";
  card._ed.rows[0].quantityText = "5";
  assert.equal(await card._editorSubmit(BASICS), true);
  assert.equal(calls[0].rows[1].food_id, "food-2");
});

test("the pending line counts the edited rows and is hidden when nothing changed", async () => {
  const { card } = savingEditor(savedOk);
  card._editorOpen();
  await card._editorLoad();
  assert.equal(card._editorPendingText(), "");
  assert.match(card._editorIngredientsHtml(), /data-ed-pending hidden/);
  card._ed.rows[0].quantityText = "5";
  assert.equal(
    card._editorPendingText(),
    "Not saved yet: 1 changed, 0 added, 0 removed. Press Save to keep them.",
  );
  assert.doesNotMatch(card._editorIngredientsHtml(), /data-ed-pending hidden/);
  const html = card._editorIngredientsHtml();
  assert.doesNotMatch(html, /ed-review|ed-save/);
});

test("the locked hint names the web switch, the Bridge options or the missing role", () => {
  const entry = (permissions, extra = {}) => ({
    ...ADMIN,
    ...extra,
    can_edit_ingredients: false,
    features: {},
    permissions: { can_read: true, can_write: true, can_admin: true, ...permissions },
  });
  const text = (card) => card._editorLockedText();
  const web = savingEditor(savedOk, {
    permissions: entry({ ingredient_edits_enabled: false }),
  }).card;
  web._hass.atelierOfflineHost = true;
  assert.match(text(web), /ATELIER_STRUCTURED_EDITS=true/);
  const ha = savingEditor(savedOk, {
    permissions: entry({ ingredient_edits_enabled: false }),
  }).card;
  assert.match(text(ha), /Mealie Atelier Bridge options/);
  const older = savingEditor(savedOk, { permissions: entry({}) }).card;
  assert.match(text(older), /Mealie Atelier Bridge options/, "an older host keeps the old text");
  const writer = savingEditor(savedOk, {
    permissions: entry({ can_admin: false, ingredient_edits_enabled: true }),
  }).card;
  assert.equal(text(writer), "Only administrators can edit ingredients.");
});

test("upload client sends a 600 KiB file as three chunks with the right indices and checksum", async () => {
  const { bytes, file } = pngFile(600 * 1024);
  const { card, calls } = editor({
    callWS: async (message) => {
      if (message.type.endsWith("upload_begin"))
        return { upload_id: "u-1", chunk_bytes: 262144, chunks: 3 };
      if (message.type.endsWith("upload_chunk")) return { received: message.index + 1 };
      return { saved: true, backup_id: "b-2", recipe: RECIPE };
    },
  });
  card._editorOpen();
  card._ed.pick = { target: "cover" };
  await card._editorUploadFlow(file);
  const begin = calls.find((c) => c.type.endsWith("upload_begin"));
  assert.equal(begin.purpose, "cover");
  assert.equal(begin.mime, "image/png");
  assert.equal(begin.size, bytes.length);
  assert.equal(begin.sha256, createHash("sha256").update(bytes).digest("hex"));
  const chunks = calls.filter((c) => c.type.endsWith("upload_chunk"));
  assert.deepEqual(
    chunks.map((c) => c.index),
    [0, 1, 2],
  );
  assert.equal(Buffer.from(chunks[0].data, "base64").length, 262144);
  assert.equal(Buffer.from(chunks[2].data, "base64").length, 600 * 1024 - 2 * 262144);
  const joined = Buffer.concat(chunks.map((c) => Buffer.from(c.data, "base64")));
  assert.ok(joined.equals(Buffer.from(bytes)));
  const set = calls.find((c) => c.type.endsWith("recipe_image_set"));
  assert.equal(set.upload_id, "u-1");
  assert.equal(set.expected_image, "tok");
  assert.equal(card._ed.upload, null);
});

test("upload client rejects a PDF by magic bytes and an oversized file before any call", async () => {
  const { card, calls } = editor();
  card._editorOpen();
  const pdf = new Uint8Array(2000);
  pdf.set(Buffer.from("%PDF-1.7"));
  await assert.rejects(() => card._editorSendFile(fileOf(pdf), "cover"), {
    code: "client_wrong_type",
  });
  await assert.rejects(
    () => card._editorSendFile({ ...fileOf(pdf), size: 11 * 1048576 }, "cover"),
    {
      code: "client_too_large",
    },
  );
  assert.deepEqual(
    calls.filter((c) => !c.type.endsWith("ingredients_get")),
    [],
  );
  card._ed.pick = { target: "cover" };
  await card._editorUploadFlow(fileOf(pdf));
  assert.equal(card._toastKind, "error");
  assert.match(card._toast, /Only JPEG, PNG and WebP/);
});

test("an expired upload session restarts from the beginning once and a cancel stops sending", async () => {
  const { file } = pngFile(300 * 1024);
  let begun = 0;
  let expireOnce = true;
  const { card, calls } = editor({
    callWS: async (message) => {
      if (message.type.endsWith("upload_begin"))
        return { upload_id: `u-${++begun}`, chunk_bytes: 262144 };
      if (message.type.endsWith("upload_chunk")) {
        if (expireOnce && message.index === 1) {
          expireOnce = false;
          throw Object.assign(new Error("gone"), { code: "upload_expired" });
        }
        return {};
      }
      return { saved: true, backup_id: "b", recipe: RECIPE };
    },
  });
  card._editorOpen();
  card._ed.pick = { target: "cover" };
  await card._editorUploadFlow(file);
  assert.equal(begun, 2);
  assert.equal(calls.find((c) => c.type.endsWith("recipe_image_set")).upload_id, "u-2");

  const cancelled = editor({
    callWS: async (message) => {
      if (message.type.endsWith("upload_begin")) return { upload_id: "u", chunk_bytes: 100000 };
      if (message.type.endsWith("upload_chunk")) {
        cancelled.card._ed.upload.cancelled = true;
        return {};
      }
      return {};
    },
  });
  cancelled.card._editorOpen();
  cancelled.card._ed.pick = { target: "cover" };
  await cancelled.card._editorUploadFlow(pngFile(300 * 1024).file);
  assert.equal(cancelled.calls.filter((c) => c.type.endsWith("upload_chunk")).length, 1);
  assert.ok(!cancelled.calls.some((c) => c.type.endsWith("recipe_image_set")));
  assert.match(cancelled.card._toast, /canceled/);
});

test("a cancel that arrives while the last chunk is in flight stops before the target command", async () => {
  const { card, calls } = editor({
    callWS: async (message) => {
      if (message.type.endsWith("upload_begin")) return { upload_id: "u", chunk_bytes: 262144 };
      if (message.type.endsWith("upload_chunk")) {
        card._ed.upload.cancelled = true;
        return {};
      }
      return { saved: true, backup_id: "b", recipe: RECIPE };
    },
  });
  card._editorOpen();
  card._ed.pick = { target: "cover" };
  await card._editorUploadFlow(pngFile(100 * 1024).file);
  assert.equal(calls.filter((c) => c.type.endsWith("upload_chunk")).length, 1);
  assert.ok(!calls.some((c) => c.type.endsWith("recipe_image_set")));
  assert.match(card._toast, /canceled/);
});

test("the servings stepper label and aria-label follow the previewed count", async () => {
  const { card } = editor();
  card._editorOpen();
  await card._editorLoad();
  const label = { textContent: "" };
  const input = {
    attrs: {},
    setAttribute(name, value) {
      this.attrs[name] = value;
    },
  };
  const query = card.shadowRoot.querySelector;
  card.shadowRoot.querySelector = (selector) =>
    selector === "[data-ed-servings-label]"
      ? label
      : selector === '[data-ed-input="servings"]'
        ? input
        : null;
  card._ed.preview = 5;
  card._editorUpdateScaled();
  card.shadowRoot.querySelector = query;
  assert.equal(label.textContent, "Preview for 5 servings");
  assert.equal(input.attrs["aria-label"], "Preview for 5 servings");
});

test("unit and food fields use the shared combobox keyboard model", async () => {
  const { card, calls } = editor({
    callWS: async (message) => {
      if (message.type.endsWith("ingredients_get")) return structuredClone(PREVIEW);
      if (message.type.endsWith("/foods"))
        return {
          items: [
            { id: "f1", name: "Basil leaves", pluralName: "" },
            { id: "f2", name: "Basil oil", pluralName: "" },
          ],
          page: 1,
          total: 2,
        };
      return {};
    },
  });
  card._editorOpen();
  await card._editorLoad();
  const key = (name) => ({
    key: name,
    target: { dataset: { edInput: "food", edRow: "0" }, value: "Basil" },
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
  });
  const down = key("ArrowDown");
  assert.equal(card._editorKeyDown(down), true, "ArrowDown opens a closed list");
  assert.ok(down.prevented);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(calls.filter((c) => c.type.endsWith("/foods")).length, 1);
  // Two items plus "Create" (admin, no exact match).
  assert.equal(card._editorComboOptions().length, 3);
  card._editorKeyDown(key("ArrowDown"));
  assert.equal(card._ed.combo.active, 0);
  card._editorKeyDown(key("End"));
  assert.equal(card._ed.combo.active, 2);
  card._editorKeyDown(key("ArrowDown"));
  assert.equal(card._ed.combo.active, 2, "the last option stays active, like in the recipe picker");
  card._editorKeyDown(key("Home"));
  assert.equal(card._ed.combo.active, 0);
  card._editorKeyDown(key("PageDown"));
  assert.equal(card._ed.combo.active, 2);
  const tab = key("Tab");
  assert.equal(card._editorKeyDown(tab), false, "Tab leaves the field");
  assert.equal(card._ed.combo, null);
  card._editorKeyDown(key("ArrowDown"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(card._editorKeyDown(key("Escape")), true);
  assert.equal(card._ed.combo, null);
  assert.match(
    card._editorComboMarkup({ id: "x", label: "Food", attrs: 'data-a="1"' }),
    /role="combobox"[^>]*aria-controls="x-list"[\s\S]*role="listbox" id="x-list"/,
  );
});

test("step photos address the step by index and id and can replace a file in one command", async () => {
  const { card, calls } = editor({
    callWS: async (message) => {
      if (message.type.endsWith("upload_begin")) return { upload_id: "u", chunk_bytes: 262144 };
      if (message.type.endsWith("step_image_add"))
        return { saved: true, backup_id: "b", file_name: "new.png", recipe: RECIPE };
      return {};
    },
  });
  card._editorOpen();
  card._ed.pick = { target: "step-a", replace: "pic-1.png" };
  await card._editorUploadFlow(pngFile(2000).file);
  const add = calls.find((c) => c.type.endsWith("step_image_add"));
  assert.equal(add.step_index, 0);
  assert.equal(add.step_id, "step-a");
  assert.equal(add.replace_file_name, "pic-1.png");
  assert.equal(calls.find((c) => c.type.endsWith("upload_begin")).purpose, "step");
  await card._editorStepRemove("step-a", "pic-1.png");
  const removal = calls.find((c) => c.type.endsWith("step_image_remove"));
  assert.deepEqual(plain(removal), {
    type: "mealie_atelier/step_image_remove",
    slug: "gnocchi",
    step_index: 0,
    step_id: "step-a",
    file_name: "pic-1.png",
  });
  const html = card._editorStepPhotosInner("step-a");
  assert.match(html, /data-ed-file-name="pic-1.png"/);
  assert.match(card._editorStepPhotosInner(""), /Save this step first/);
});

test("after a step photo change the step rows follow the new step ids Mealie assigned", async () => {
  // Mealie writes new step ids on every PATCH, so the photo controls must be re-pointed.
  const renewed = {
    ...RECIPE,
    recipeInstructions: [
      { id: "step-a2", text: "Boil", imageUrls: ["/api/recipe-asset/recipe-42/pic-2.png"] },
      { id: "step-b2", text: "Serve", imageUrls: [] },
    ],
  };
  const { card } = editor({
    callWS: async (message) => {
      if (message.type.endsWith("upload_begin")) return { upload_id: "u", chunk_bytes: 262144 };
      if (message.type.endsWith("step_image_add"))
        return { saved: true, backup_id: "b", file_name: "pic-2.png", recipe: renewed };
      return {};
    },
  });
  const row = (id) => {
    const box = { dataset: { edStepPhotos: id }, innerHTML: "" };
    return { dataset: { stepId: id }, box, querySelector: () => box };
  };
  const rows = [row("step-a"), row("step-b")];
  card.shadowRoot.querySelectorAll = (selector) =>
    selector === "[data-editor-step]"
      ? rows
      : selector === "[data-ed-step-photos]"
        ? rows.map((r) => r.box)
        : [];
  card._editorOpen();
  card._ed.pick = { target: "step-a" };
  await card._editorUploadFlow(pngFile(2000).file);
  assert.deepEqual(
    rows.map((r) => r.dataset.stepId),
    ["step-a2", "step-b2"],
  );
  assert.deepEqual(
    rows.map((r) => r.box.dataset.edStepPhotos),
    ["step-a2", "step-b2"],
  );
  assert.match(card._editorStepPhotosInner("step-a2"), /data-ed-file-name="pic-2.png"/);
});

test("cover removal and restore go through the commands with their revision guards", async () => {
  const { card, calls } = editor({
    callWS: async (message) => {
      if (message.type.endsWith("recipe_backups"))
        return {
          backups: [
            {
              backup_id: "b-9",
              created_at: "2030-01-02T10:15:00Z",
              user_name: "Kai",
              kind: "image",
              summary: "Cover photo replaced",
              has_image: true,
            },
          ],
        };
      if (message.type.endsWith("ingredients_get")) return structuredClone(PREVIEW);
      return { deleted: true, restored: true, backup_id: "b-10", recipe: RECIPE };
    },
  });
  card._editorOpen();
  await card._editorLoad();
  await card._editorCoverRemove();
  assert.equal(calls.find((c) => c.type.endsWith("recipe_image_delete")).expected_image, "tok");
  await card._editorToggleHistory();
  const html = card._editorHistoryHtml();
  assert.match(html, /<small>Cover photo<\/small>/);
  assert.match(html, /data-action="ed-restore-ask"/);
  await card._editorClick({ dataset: { action: "ed-restore-ask", value: "b-9" } });
  assert.match(card._editorHistoryHtml(), /Your current state is saved as a backup first/);
  await card._editorRestore("b-9");
  assert.deepEqual(plain(calls.find((c) => c.type.endsWith("recipe_restore"))), {
    type: "mealie_atelier/recipe_restore",
    slug: "gnocchi",
    backup_id: "b-9",
  });
  assert.equal(card._ed.lastBackup.id, "b-10");
});

test("combobox search, create and the already existed notice", async () => {
  const { card, calls } = editor({
    callWS: async (message) => {
      if (message.type.endsWith("ingredients_get")) return structuredClone(PREVIEW);
      if (message.type.endsWith("/foods"))
        return {
          items: [{ id: "food-9", name: "Basil leaves", pluralName: "" }],
          page: 1,
          total: 1,
        };
      return { id: "food-10", name: "Basil", pluralName: "", existing: true };
    },
  });
  card._editorOpen();
  await card._editorLoad();
  card._editorComboOpen("food", 0, "Basil");
  await new Promise((resolve) => setTimeout(resolve, 5));
  const search = calls.find((c) => c.type.endsWith("/foods"));
  assert.equal(search.search, "Basil");
  assert.equal(search.per_page, 8);
  const options = card._editorComboOptions();
  assert.deepEqual(
    options.map((o) => o.type),
    ["item", "create"],
  );
  assert.match(card._editorOptionsHtml(), /Create “Basil”/);
  await card._editorChoose(1);
  assert.equal(calls.find((c) => c.type.endsWith("food_create")).name, "Basil");
  assert.equal(card._ed.rows[0].food.id, "food-10");
  assert.equal(card._ed.notice, "Already existed, linked");
  assert.equal(card._ed.combo, null);
});

test("the edit dialog has no plain-text ingredient textarea and shows structured rows", async () => {
  const { cards, card } = editor();
  card._modal = "edit";
  card._editorOpen();
  card._render();
  const markup = cards.document.markup;
  assert.doesNotMatch(markup, /name="ingredients"/);
  assert.doesNotMatch(markup, /replace_ingredients/);
  assert.match(markup, /data-editor-ingredients/);
  assert.match(markup, /accept="image\/jpeg,image\/png,image\/webp"/);
  await card._editorLoad();
  const rows = card._editorIngredientsHtml();
  assert.match(rows, /inputmode="decimal"/);
  assert.match(rows, /role="combobox"/);
  assert.match(rows, /aria-label="Quantity · Ingredient 1"/);
  assert.match(rows, /aria-label="Move ingredient 2 up"/);
  assert.match(rows, /Original text:/);
});

test("the editor is hidden without admin rights and ingredients stay read-only without the feature", () => {
  const writer = {
    permissions: { can_read: true, can_write: true, can_admin: false },
    can_write: true,
    can_manage: false,
    can_edit_ingredients: false,
  };
  const { cards, card } = editor({ permissions: writer });
  card._modal = "recipe";
  card._render();
  assert.doesNotMatch(cards.document.markup, /data-action="edit-form"/);
  card._modal = "edit";
  card._render();
  assert.doesNotMatch(cards.document.markup, /data-editor-ingredients>[^]*data-ed-input/);
  assert.match(card._editorIngredientsSection(), /Structured ingredient editing is switched off/);
  const admin = editor();
  admin.card._modal = "recipe";
  admin.card._render();
  assert.match(admin.cards.document.markup, /data-action="edit-form"/);
});

test("permissions prefer the new fields and fall back to the legacy mirrors; errors map to err keys", () => {
  const legacy = editor({
    permissions: { can_write: true, can_manage: true, can_edit_ingredients: true },
  }).card;
  assert.equal(legacy._permissions.can_admin, true);
  assert.equal(legacy._permissions.can_read, true);
  assert.deepEqual(plain(legacy._permissions.limits), {});
  const modern = editor({
    permissions: {
      permissions: { can_read: true, can_write: false, can_admin: false },
      can_write: true,
      can_manage: true,
    },
  }).card;
  assert.equal(modern._permissions.can_write, false);
  assert.equal(modern._permissions.can_manage, false);
  const derived = editor({
    permissions: {
      permissions: { can_read: true, can_write: true, can_admin: true },
      features: FEATURES,
    },
  }).card;
  assert.equal(derived._permissions.can_edit_ingredients, true);
  assert.equal(
    derived._errorText({ code: "write_unverified", message: "x" }).startsWith("Mealie accepted"),
    true,
  );
  assert.equal(derived._errorText({ code: "no_such_code", message: "Plain" }), "Plain");
  assert.equal(derived._errorText({}), "Something went wrong.");
  const german = editor({ language: "de" }).card;
  assert.match(german._errorText({ code: "backup_failed" }), /Backup/);
});

test("every editor and err translation key used by the component exists in en and de", () => {
  const source = readFileSync(
    new URL("../src/components/recipe-editor.js", import.meta.url),
    "utf8",
  );
  const locales = ["en", "de"].map((name) =>
    JSON.parse(readFileSync(new URL(`../src/i18n/${name}.json`, import.meta.url), "utf8")),
  );
  const used = new Set([...source.matchAll(/this\.t\(\s*"([A-Za-z.]+)"/g)].map((m) => m[1]));
  for (const key of "editorIngredientsLocked editorQuantity editorUnit editorFood editorNote editorOriginal editorAddIngredient editorMoveUp editorMoveDown editorRemoveRow editorCreateOption editorCreatedExisting editorQuantityInvalid editorServingsPreview editorServingsReset editorSaveSummary editorReloadChanged editorSavedWithBackup editorHistory editorRestore editorRestoreConfirm editorPhoto editorPhotoReplace editorPhotoRemove editorPhotoRemoveConfirm editorStepPhotoAdd editorStepPhotoKeptInMealie editorUploadTooLarge editorUploadWrongType editorUploadProgress editorUploadCancel".split(
    " ",
  ))
    used.add(key);
  for (const code of "not_configured invalid_request mealie_auth mealie_error conflict recipe_changed disabled use_structured_editor write_unverified backup_failed backup_not_found upload_invalid upload_expired upload_busy step_not_found".split(
    " ",
  ))
    used.add("err" + code.replace(/(?:^|_)([a-z])/g, (m, c) => c.toUpperCase()));
  for (const [i, locale] of locales.entries())
    for (const key of used)
      assert.ok(key in locale || `${key}.other` in locale, `${["en", "de"][i]}.${key}`);
  const german = locales[1];
  for (const key of used) {
    if (!key.startsWith("editor") && !key.startsWith("err")) continue;
    const text = german[key] ?? german[`${key}.other`];
    assert.doesNotMatch(text, /[—–]/, key);
    assert.doesNotMatch(text, /\b(ae|oe|ue)\b|[^a-zäöüß](Aender|Loesch)/i, key);
  }
});

test("version history builds a localized summary with plurals and falls back to the stored text", async () => {
  const backups = [
    {
      backup_id: "a",
      created_at: "2030-01-02T10:15:00Z",
      user_name: "Kai",
      kind: "ingredients",
      ingredient_count: 1,
      summary: "1 ingredients",
    },
    {
      backup_id: "b",
      created_at: "2030-01-02T10:16:00Z",
      user_name: "Kai",
      kind: "ingredients",
      ingredient_count: 4,
      summary: "4 ingredients",
    },
    {
      backup_id: "c",
      created_at: "2030-01-02T10:17:00Z",
      user_name: "Kai",
      kind: "instructions",
      step_count: 1,
      summary: "1 steps",
    },
    {
      backup_id: "d",
      created_at: "2030-01-02T10:18:00Z",
      user_name: "Kai",
      kind: "instructions",
      step_count: 3,
      summary: "3 steps",
    },
    {
      backup_id: "e",
      created_at: "2030-01-02T10:19:00Z",
      user_name: "Kai",
      kind: "basics",
      summary: "Name, description and servings",
    },
    {
      backup_id: "f",
      created_at: "2030-01-02T10:20:00Z",
      user_name: "Kai",
      kind: "ingredients",
      summary: "Old stored text",
    },
  ];
  const html = async (language) => {
    const { card } = editor({
      language,
      callWS: async (message) =>
        message.type.endsWith("recipe_backups") ? { backups } : structuredClone(PREVIEW),
    });
    card._editorOpen();
    await card._editorLoad();
    await card._editorToggleHistory();
    return [...card._editorHistoryHtml().matchAll(/<small>(.*?)<\/small>/g)].map((m) => m[1]);
  };
  assert.deepEqual(await html("de"), [
    "1 Zutat",
    "4 Zutaten",
    "1 Schritt",
    "3 Schritte",
    "Name, Beschreibung und Portionen",
    "Old stored text",
  ]);
  assert.deepEqual(await html("en"), [
    "1 ingredient",
    "4 ingredients",
    "1 step",
    "3 steps",
    "Name, description and servings",
    "Old stored text",
  ]);
});

test("the servings preview field is normalized to the clamped value on change", async () => {
  const { card } = editor();
  card._editorOpen();
  await card._editorLoad();
  for (const [typed, shown] of [
    ["150", "100"],
    ["0", String(card._ed.servings)],
    ["-3", "1"],
  ]) {
    const target = { dataset: { edInput: "servings" }, value: typed, matches: () => false };
    card._editorInput({ type: "input", target });
    assert.equal(target.value, typed);
    card._editorFocusEvent({ type: "change", target });
    assert.equal(target.value, shown);
  }
});

test("the version history toggle uses one term for show and hide", () => {
  const de = JSON.parse(readFileSync(new URL("../src/i18n/de.json", import.meta.url), "utf8"));
  const en = JSON.parse(readFileSync(new URL("../src/i18n/en.json", import.meta.url), "utf8"));
  assert.equal(de.editorHistoryShow, "Versionsverlauf anzeigen");
  assert.equal(en.editorHistoryShow, "Show version history");
});
