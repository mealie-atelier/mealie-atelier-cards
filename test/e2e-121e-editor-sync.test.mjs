import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadCards, makeCard } from "./support/card-harness.mjs";

let formValues = {};
class FakeFormData {
  entries() {
    return Object.entries(formValues);
  }
}
const LONG = `${"Donaudampfschifffahrts".repeat(6)}kapitän`.padEnd(140, "x");

async function submitEdit(values) {
  const card = makeCard(loadCards({ globals: { FormData: FakeFormData } }));
  card._detail = { slug: "long", name: LONG };
  const sent = [];
  const flashes = [];
  card._ws = async (type, opts) => {
    sent.push({ action: opts.action, payload: opts.payload });
    return {};
  };
  card._refresh = async () => {};
  card._flash = (text) => flashes.push(text);
  const form = {
    dataset: { form: "edit" },
    querySelectorAll: () => [],
    querySelector: () => ({ disabled: false, setAttribute() {}, removeAttribute() {} }),
  };
  formValues = values;
  await card._handleSubmit({ target: { closest: () => form }, preventDefault() {} });
  return { sent, flashes };
}

test("an unchanged 140 character name is not sent when only servings change", async () => {
  assert.equal(LONG.length, 140);
  const { sent } = await submitEdit({ name: LONG, description: "", servings: "2.5" });
  assert.equal(sent.length, 1);
  assert.equal("name" in sent[0].payload, false);
  assert.equal(sent[0].payload.servings, 2.5);
});

test("a changed name over 120 characters is refused instead of cut", async () => {
  const { sent, flashes } = await submitEdit({ name: `${LONG}x`, description: "", servings: "2" });
  assert.equal(sent.length, 0);
  // The limit is reported inline at the name field (e2e-121k-editor-contrast), never as a re-rendering toast.
  assert.deepEqual(flashes, []);
});

test("a changed name within 120 characters is sent", async () => {
  const { sent } = await submitEdit({ name: "Short", description: "", servings: "2" });
  assert.equal(sent[0].payload.name, "Short");
});

test("the photo button shows a plus when there is no photo and a pencil with one", () => {
  const src = readFileSync(new URL("../src/components/recipe-editor.js", import.meta.url), "utf8");
  assert.match(src, /icon\(image \? "edit" : "plus", 15\)/);
});

test("servings are not sent when the saved value is unchanged, even outside the limits", async () => {
  const card = makeCard(loadCards({ globals: { FormData: FakeFormData } }));
  card._detail = { slug: "big", name: "Big", recipeServings: 150 };
  const sent = [];
  card._ws = async (type, opts) => {
    sent.push({ action: opts.action, payload: opts.payload });
    return {};
  };
  card._refresh = async () => {};
  card._flash = () => {};
  const form = {
    dataset: { form: "edit" },
    querySelectorAll: () => [],
    querySelector: () => ({ disabled: false, setAttribute() {}, removeAttribute() {} }),
  };
  formValues = { name: "Big", description: "New text", servings: "150" };
  await card._handleSubmit({ target: { closest: () => form }, preventDefault() {} });
  assert.equal(sent.length, 1);
  assert.equal("servings" in sent[0].payload, false);
  formValues = { name: "Big", description: "x", servings: "" };
  await card._handleSubmit({ target: { closest: () => form }, preventDefault() {} });
  assert.equal(sent.length, 1, "an emptied field with a saved value is refused, not dropped");
});

test("changed servings above 100 or at most 0 skip the mutation without a toast", async () => {
  for (const bad of ["150", "0", "-1"]) {
    const { sent, flashes } = await submitEdit({ name: LONG, description: "", servings: bad });
    assert.equal(sent.length, 0, bad);
    assert.equal(flashes.length, 0, "the inline error replaces the toast");
  }
});

test("changed fractional servings within the limits are sent", async () => {
  const { sent } = await submitEdit({ name: LONG, description: "", servings: "100" });
  assert.equal(sent[0].payload.servings, 100);
});

const STORED = {
  slug: "soup",
  name: "Soup",
  description: "Warm",
  recipeServings: 4,
  recipeInstructions: [
    { id: "s1", text: "Chop" },
    { id: "s2", text: "Boil" },
  ],
};
const step = (id, value) => ({ value, closest: () => ({ dataset: { stepId: id } }) });

async function submitSteps(values, steps, { answer = {} } = {}) {
  const card = makeCard(loadCards({ globals: { FormData: FakeFormData } }));
  card._detail = structuredClone(STORED);
  const sent = [];
  const flashes = [];
  const labels = [];
  card._ws = async (type, opts) => {
    sent.push({ type, action: opts?.action, payload: opts?.payload });
    labels.push(button.innerHTML);
    return answer;
  };
  card._refresh = async () => {};
  card._flash = (text) => flashes.push(text);
  const button = { disabled: false, innerHTML: "Save", setAttribute() {}, removeAttribute() {} };
  const form = {
    dataset: { form: "edit" },
    querySelectorAll: (selector) => (selector === "[data-step-text]" ? steps : []),
    querySelector: () => button,
  };
  formValues = values;
  await card._handleSubmit({ target: { closest: () => form }, preventDefault() {} });
  return { sent, flashes, labels, button, card };
}
const SAME = { name: "Soup", description: "Warm", servings: "4" };
const SAME_STEPS = () => [step("s1", "Chop"), step("s2", "Boil")];

test("edited steps are sent without any checkbox and without touching the basics", async () => {
  const { sent, flashes } = await submitSteps(SAME, [
    step("s1", "Chop finely"),
    step("s2", "Boil"),
  ]);
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].payload)), {
    slug: "soup",
    instructions: [
      { id: "s1", text: "Chop finely" },
      { id: "s2", text: "Boil" },
    ],
  });
  assert.deepEqual(flashes, ["Saved"]);
});

test("reordered, added and removed steps count as a step change", async () => {
  for (const steps of [
    [step("s2", "Boil"), step("s1", "Chop")],
    [...SAME_STEPS(), step("", "Serve")],
    [step("s1", "Chop")],
  ]) {
    const { sent } = await submitSteps(SAME, steps);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].payload.instructions);
    assert.equal("description" in sent[0].payload, false);
  }
});

test("blank step rows are dropped and do not count as a change", async () => {
  const { sent, flashes } = await submitSteps(SAME, [...SAME_STEPS(), step("", "   ")]);
  assert.deepEqual(sent, []);
  assert.deepEqual(flashes, ["No changes"]);
});

test("saving without any change sends nothing and says so", async () => {
  const { sent, flashes, card } = await submitSteps(SAME, SAME_STEPS());
  assert.deepEqual(sent, []);
  assert.deepEqual(flashes, ["No changes"]);
  assert.equal(card._modal, null);
});

test("an answer with unchanged true after a basics edit says No changes", async () => {
  const { sent, flashes } = await submitSteps({ ...SAME, description: "Warm  " }, SAME_STEPS());
  assert.deepEqual(sent, [], "a whitespace only edit is not a change");
  assert.deepEqual(flashes, ["No changes"]);
  const real = await submitSteps({ ...SAME, name: "Soup 2" }, SAME_STEPS(), {
    answer: { unchanged: true },
  });
  assert.equal(real.sent.length, 1);
  assert.deepEqual(real.flashes, ["No changes"]);
});

test("the Save button shows a busy label while the request runs and is restored on failure", async () => {
  const ok = await submitSteps({ ...SAME, name: "Soup 2" }, SAME_STEPS());
  assert.match(ok.labels[0], /Saving/);
  assert.equal(ok.button.disabled, true);
  const card = makeCard(loadCards({ globals: { FormData: FakeFormData } }));
  card._detail = structuredClone(STORED);
  card._ws = async () => {
    throw new Error("down");
  };
  card._flash = () => {};
  const button = { disabled: false, innerHTML: "Save", setAttribute() {}, removeAttribute() {} };
  const form = {
    dataset: { form: "edit" },
    querySelectorAll: () => [],
    querySelector: () => button,
  };
  formValues = { ...SAME, name: "Soup 2" };
  await card._handleSubmit({ target: { closest: () => form }, preventDefault() {} });
  assert.equal(button.disabled, false);
  assert.match(button.innerHTML, /Save/);
  assert.doesNotMatch(button.innerHTML, /Saving/);
});
