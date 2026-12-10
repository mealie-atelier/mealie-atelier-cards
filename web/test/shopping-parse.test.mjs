import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { acceptParsed, PARSER, PARSE_THRESHOLD } from "../shopping-parse.mjs";

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/parser-cases.json", import.meta.url), "utf8"),
);

test("the fixture agrees with the module constants", () => {
  assert.equal(fixture.parser, PARSER);
  assert.equal(fixture.threshold, PARSE_THRESHOLD);
  assert.ok(fixture.cases.length >= 22);
});

for (const c of fixture.cases)
  test(`acceptParsed: ${c.name}`, () => {
    assert.deepEqual(acceptParsed(c.response), c.expected);
  });
