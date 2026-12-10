import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { acceptParsed, normalizeTyped, PARSER, PARSE_THRESHOLD } from "../shopping-parse.mjs";

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/parser-cases.json", import.meta.url), "utf8"),
);

test("the fixture agrees with the module constants", () => {
  assert.equal(fixture.parser, PARSER);
  assert.equal(fixture.floor, PARSE_THRESHOLD);
  assert.ok(fixture.cases.length >= 22);
});

for (const c of fixture.cases)
  test(`acceptParsed: ${c.name}`, () => {
    assert.deepEqual(acceptParsed(c.input, c.response), c.expected);
  });

for (const c of fixture.calibration)
  test(`acceptParsed on a real Mealie answer (${c.locale}): ${c.input}`, () => {
    assert.deepEqual(acceptParsed(c.input, c.response), c.expected);
  });

test("the calibration keeps both outcomes and the traps that shaped the rule", () => {
  const by = new Map(fixture.calibration.map((c) => [`${c.locale}:${c.input}`, c.expected]));
  assert.ok(fixture.calibration.filter((c) => c.expected).length >= 150);
  assert.ok(fixture.calibration.filter((c) => !c.expected).length >= 100);
  for (const trap of [
    "Eis",
    "Hefte",
    "2-3 Zwiebeln",
    "Milch 3,5%",
    "3 x 250 g Butter",
    "2 bis 3 Äpfel",
  ])
    assert.equal(by.get(`de:${trap}`), null, trap);
  assert.equal(by.get("de:100 g Butter, weich").note, "weich");
  assert.equal(by.get("de:1,5 kg Kartoffeln").quantity, 1.5);
  assert.equal(by.get("en:1 1/2 lb ground beef").quantity, 1.5);
  assert.equal(by.get("en:approx. 2 bananas").note, "approx.");
});

test("normalizeTyped turns decimal commas into points and trims", () => {
  assert.equal(normalizeTyped("1,5 kg Kartoffeln"), "1.5 kg Kartoffeln");
  assert.equal(normalizeTyped("  Milch  "), "Milch");
  assert.equal(normalizeTyped("Milch, 1,5%"), "Milch, 1.5%");
});
