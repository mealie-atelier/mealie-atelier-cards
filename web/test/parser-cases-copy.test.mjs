import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const CARDS = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const BRIDGE = resolve(CARDS, process.env.MEALIE_ATELIER_BRIDGE_DIR || "../mealie-atelier-bridge");
const other = resolve(BRIDGE, "tests/fixtures/parser_cases.json");

test(
  "the parser fixture is byte for byte the Bridge copy",
  { skip: existsSync(other) ? false : "bridge checkout not found" },
  () => {
    const mine = resolve(CARDS, "web/test/fixtures/parser-cases.json");
    assert.ok(readFileSync(mine).equals(readFileSync(other)));
  },
);
