import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { OfflineLedger, validateOperation } from "../offline-ledger.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const fixture = JSON.parse(readFileSync(join(ROOT, "test/fixtures/parser-cases.json"), "utf8"));
const byName = (name) => fixture.cases.find((c) => c.name === name);
const json = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

/** Mealie stand-in. `rig.parser(body, res)` and `rig.item(body, res)` decide the answers. */
async function standIn() {
  const log = [];
  const rig = {
    parser: (body, res) => json(res, 500, {}),
    item: (body, res) => json(res, 201, { createdItems: [{ id: "new" }], updatedItems: [] }),
  };
  const held = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    log.push({ method: req.method, path: url.pathname, body });
    if (url.pathname === "/api/parser/ingredient" && req.method === "POST") {
      held.push(res);
      return rig.parser(body, res);
    }
    if (url.pathname === "/api/households/shopping/items" && req.method === "POST")
      return rig.item(body, res);
    return json(res, 404, {});
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const stop = () => {
    for (const res of held) res.destroy();
    server.close();
  };
  return { port: server.address().port, log, rig, stop };
}

async function launch(remote, extra = {}) {
  const child = spawn(process.execPath, [join(ROOT, "server.mjs")], {
    env: {
      ...process.env,
      MEALIE_URL: `http://127.0.0.1:${remote.port}`,
      MEALIE_API_TOKEN: "DEMO_MOCK_TOKEN",
      ATELIER_DATA_DIR: await mkdtemp(join(tmpdir(), "atelier-add-parse-")),
      ATELIER_PASSWORD: "long-enough-password",
      ATELIER_USERNAME: "atelier",
      PORT: "0",
      HOST: "127.0.0.1",
      ...extra,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const port = await new Promise((resolve, reject) => {
    let out = "";
    const timeout = setTimeout(() => reject(Error("App did not start")), 5000);
    child.stdout.on("data", (chunk) => {
      out += chunk.toString();
      const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) {
        clearTimeout(timeout);
        resolve(Number(m[1]));
      }
    });
    child.once("exit", (code) => reject(Error("App exited " + code)));
  });
  return {
    port,
    stop: async () => {
      child.kill("SIGTERM");
      await Promise.race([once(child, "exit"), new Promise((r) => setTimeout(r, 2000))]);
    },
  };
}
const headers = {
  Authorization: "Basic " + Buffer.from("atelier:long-enough-password").toString("base64"),
  "Content-Type": "application/json",
  "X-Atelier-Request": "1",
};
const post = (app, body) =>
  fetch(`http://127.0.0.1:${app.port}/api/bridge`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
const add = (app, payload) =>
  post(app, { type: "mealie_atelier/mutate", action: "shopping_add", payload });
const replay = (app, payload) =>
  post(app, {
    type: "mealie_atelier/offline_replay",
    operation: { id: randomUUID(), action: "shopping_add", payload },
  });

async function withApp(fn, extra) {
  const remote = await standIn();
  const app = await launch(remote, extra);
  try {
    await fn(remote, app);
  } finally {
    await app.stop();
    remote.stop();
  }
}
const answer = (name) => (body, res) => json(res, 200, byName(name).response);
const parserCalls = (remote) => remote.log.filter((x) => x.path === "/api/parser/ingredient");
const itemPosts = (remote) =>
  remote.log.filter((x) => x.path === "/api/households/shopping/items" && x.method === "POST");
const typedPost = (note) => ({ shoppingListId: "l1", note, quantity: 0, checked: false });

test("an accepted parse sends one structured item", async () => {
  await withApp(async (remote, app) => {
    remote.rig.parser = answer("food and unit known");
    const r = await add(app, { list_id: "l1", note: "2 EL sugar", parse: true });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).parsed, true);
    assert.deepEqual(
      parserCalls(remote).map((x) => x.body),
      [{ parser: "nlp", ingredient: "2 EL sugar" }],
    );
    const e = byName("food and unit known").expected;
    assert.deepEqual(
      itemPosts(remote).map((x) => x.body),
      [
        {
          shoppingListId: "l1",
          foodId: e.foodId,
          unitId: e.unitId,
          quantity: 2,
          note: "",
          checked: false,
        },
      ],
    );
  });
});

test("the remainder stays as the note, an absent unit sends no unitId, the label is carried", async () => {
  await withApp(async (remote, app) => {
    remote.rig.parser = answer("remainder stays as note");
    await add(app, { list_id: "l1", note: "2 EL sugar, sifted", parse: true });
    remote.rig.parser = answer("food label is carried");
    await add(app, { list_id: "l1", note: "400 Tomaten", parse: true });
    const [first, second] = itemPosts(remote).map((x) => x.body);
    assert.equal(first.note, "sifted");
    assert.ok(!("unitId" in second));
    assert.ok(!("isFood" in second));
    assert.equal(second.labelId, byName("food label is carried").expected.labelId);
    assert.ok(!("labelId" in first));
  });
});

test("the parser gets decimal points, the typed text stays as typed", async () => {
  await withApp(async (remote, app) => {
    remote.rig.parser = answer("one part below the floor");
    const r = await add(app, { list_id: "l1", note: "1,5 kg Kartoffeln", parse: true });
    assert.equal((await r.json()).parsed, false);
    assert.deepEqual(
      parserCalls(remote).map((x) => x.body),
      [{ parser: "nlp", ingredient: "1.5 kg Kartoffeln" }],
    );
    assert.deepEqual(
      itemPosts(remote).map((x) => x.body),
      [typedPost("1,5 kg Kartoffeln")],
    );
  });
});

test("a rejected parse sends the typed text", async () => {
  for (const name of [
    "one part below the floor",
    "unit recognised but not in Mealie",
    "food recognised but not in Mealie",
  ])
    await withApp(async (remote, app) => {
      remote.rig.parser = answer(name);
      const typed = byName(name).input;
      const r = await add(app, { list_id: "l1", note: typed, parse: true });
      assert.equal((await r.json()).parsed, false, name);
      assert.equal(parserCalls(remote).length, 1);
      assert.deepEqual(
        itemPosts(remote).map((x) => x.body),
        [typedPost(typed)],
        name,
      );
    });
});

test("a failing parser sends the typed text", async () => {
  await withApp(async (remote, app) => {
    const r = await add(app, { list_id: "l1", note: "2 EL sugar", parse: true });
    assert.equal(r.status, 200);
    assert.deepEqual(
      itemPosts(remote).map((x) => x.body),
      [typedPost("2 EL sugar")],
    );
  });
});

test("a parser that never answers falls back to the typed text after the timeout", async () => {
  // ATELIER_PARSE_TIMEOUT_MS only shortens the 4 s limit for this test.
  await withApp(
    async (remote, app) => {
      remote.rig.parser = () => {};
      const started = Date.now();
      const r = await add(app, { list_id: "l1", note: "2 EL sugar", parse: true });
      assert.equal(r.status, 200);
      assert.ok(Date.now() - started < 5000);
      assert.deepEqual(
        itemPosts(remote).map((x) => x.body),
        [typedPost("2 EL sugar")],
      );
    },
    { ATELIER_PARSE_TIMEOUT_MS: "300" },
  );
});

test("Mealie refusing the structured item (422) falls back to the text add", async () => {
  await withApp(async (remote, app) => {
    remote.rig.parser = answer("food and unit known");
    let n = 0;
    remote.rig.item = (body, res) =>
      ++n === 1 ? json(res, 422, {}) : json(res, 201, { createdItems: [{ id: "t" }] });
    const r = await add(app, { list_id: "l1", note: "2 EL sugar", parse: true });
    assert.equal(r.status, 200);
    const posts = itemPosts(remote).map((x) => x.body);
    assert.equal(posts.length, 2);
    assert.deepEqual(posts[1], typedPost("2 EL sugar"));
    assert.equal((await r.json()).parsed, false);
  });
});

test("a server error on the structured item is not retried as a text add", async () => {
  await withApp(async (remote, app) => {
    remote.rig.parser = answer("food and unit known");
    remote.rig.item = (body, res) => json(res, 500, {});
    const r = await add(app, { list_id: "l1", note: "2 EL sugar", parse: true });
    assert.ok(r.status >= 500);
    assert.equal(itemPosts(remote).length, 1);
  });
});

test("only the boolean true asks the parser", async () => {
  await withApp(async (remote, app) => {
    remote.rig.parser = answer("food and unit known");
    for (const extra of [{}, { parse: false }, { parse: "true" }, { parse: 1 }]) {
      const r = await add(app, { list_id: "l1", note: "2 EL sugar", ...extra });
      assert.equal((await r.json()).parsed, false);
    }
    assert.equal(parserCalls(remote).length, 0);
    assert.equal(itemPosts(remote).length, 4);
  });
});

test("the ledger keeps parse only for the boolean true", () => {
  const op = (payload) => ({ id: randomUUID(), action: "shopping_add", payload });
  assert.deepEqual(validateOperation(op({ list_id: "l1", note: "x", parse: true })).payload, {
    list_id: "l1",
    note: "x",
    parse: true,
  });
  for (const parse of [false, "true", 1, null])
    assert.deepEqual(validateOperation(op({ list_id: "l1", note: "x", parse, junk: 1 })).payload, {
      list_id: "l1",
      note: "x",
    });
});

test("the ledger passes parse on to the add and a replay without it makes no parser request", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-ledger-parse-"));
  try {
    const sent = [];
    const ledger = new OfflineLedger({
      dir,
      readItem: async () => ({}),
      readItems: async () => [],
      mutate: async (action, payload) => sent.push(payload),
    });
    const op = (payload) => ({ id: randomUUID(), action: "shopping_add", payload });
    await ledger.process(op({ list_id: "l1", note: "a" }));
    await ledger.process(op({ list_id: "l1", note: "b", parse: true }));
    assert.deepEqual(sent, [
      { list_id: "l1", note: "a" },
      { list_id: "l1", note: "b", parse: true },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an offline replay parses only when the queued add carries parse: true", async () => {
  await withApp(async (remote, app) => {
    remote.rig.parser = answer("food and unit known");
    assert.equal((await replay(app, { list_id: "l1", note: "2 EL sugar" })).status, 200);
    assert.equal(parserCalls(remote).length, 0);
    assert.deepEqual(itemPosts(remote)[0].body, typedPost("2 EL sugar"));
    assert.equal(
      (await replay(app, { list_id: "l1", note: "2 EL sugar", parse: true })).status,
      200,
    );
    assert.equal(parserCalls(remote).length, 1);
    assert.ok("foodId" in itemPosts(remote)[1].body);
  });
});

// Offline client

async function offlineClient(online) {
  globalThis.self ??= globalThis;
  const channel = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = undefined;
  const { AtelierOfflineClient } = await import("../public/offline-client.js");
  globalThis.BroadcastChannel = channel;
  const store = globalThis.self.AtelierOfflineCore;
  store.putOp = async () => {};
  store.deleteOp = async () => {};
  Object.defineProperty(globalThis.navigator, "onLine", { value: online, configurable: true });
  const client = new AtelierOfflineClient();
  client.enabled = true;
  client.sync = async () => {};
  client.snapshot = { lists: [{ id: "l1", name: "Groceries" }], items: [] };
  return client;
}

test("an add queued offline loses parse, one queued online keeps it", async () => {
  const offline = await offlineClient(false);
  await offline.enqueue("shopping_add", { list_id: "l1", note: "2 EL sugar", parse: true });
  assert.deepEqual(offline.operations[0].payload, { list_id: "l1", note: "2 EL sugar" });
  const online = await offlineClient(true);
  await online.enqueue("shopping_add", { list_id: "l1", note: "2 EL sugar", parse: true });
  await online.enqueue("shopping_add", { list_id: "l1", note: "Milch", parse: "true" });
  await online.enqueue("shopping_add", { list_id: "l1", note: "Brot" });
  assert.deepEqual(
    online.operations.map((x) => x.payload),
    [
      { list_id: "l1", note: "2 EL sugar", parse: true },
      { list_id: "l1", note: "Milch" },
      { list_id: "l1", note: "Brot" },
    ],
  );
});
