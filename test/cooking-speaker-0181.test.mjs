import assert from "node:assert/strict";
import test from "node:test";
import { loadCards, makeCard } from "./support/card-harness.mjs";

function setup({ config = {}, callApi, callService, storage } = {}) {
  const calls = { api: [], service: [], spoken: [], cancels: 0, audio: [] };
  const synthesis = {
    cancel: () => calls.cancels++,
    speak: (u) => calls.spoken.push(u),
  };
  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.paused = false;
      calls.audio.push(this);
    }
    async play() {}
    pause() {
      this.paused = true;
    }
  }
  const cards = loadCards({
    window: { speechSynthesis: synthesis, location: { origin: "https://ha.local" } },
    globals: {
      ...(storage ? { localStorage: storage } : {}),
      speechSynthesis: synthesis,
      Audio: FakeAudio,
      SpeechSynthesisUtterance: class {
        constructor(text) {
          this.text = text;
        }
      },
    },
  });
  const card = makeCard(cards, {
    hass: {
      language: "de",
      callWS: async () => ({}),
      callApi:
        callApi ||
        (async (method, path, body) => {
          calls.api.push([method, path, body]);
          return { path: "/api/tts_proxy/abc.mp3", url: "http://x/api/tts_proxy/abc.mp3" };
        }),
      callService: callService || (async (...a) => calls.service.push(a)),
    },
  });
  Object.assign(card._config, config);
  card._modal = "cook";
  card._cookIndex = 0;
  card.flashes = [];
  card._flash = (text, kind) => card.flashes.push([text, kind]);
  card._detail = { slug: "p", name: "P", recipeInstructions: [{ text: "Mix" }] };
  card._render = () => {};
  return { card, calls };
}
const click = (card, action) => {
  const button = { dataset: { action }, disabled: false, closest: () => button };
  return card._handleClick({ target: { closest: () => button }, preventDefault() {} });
};
const settle = () => new Promise((r) => setTimeout(r, 0));
const speaker = { cooking_tts_engine: "tts.piper", cooking_media_player: "media_player.kitchen" };
const plain = (calls) => JSON.parse(JSON.stringify(calls.service));

test("keep volume never calls volume_set", async () => {
  const { card, calls } = setup({ config: { ...speaker, cooking_volume: "keep" } });
  await click(card, "studio-ha-quiet");
  await click(card, "studio-read-step");
  await settle();
  assert.deepEqual(
    calls.service.map((c) => c[1]),
    ["speak"],
  );
});

test("a numeric volume still sets the quiet volume", async () => {
  const { card, calls } = setup({ config: { ...speaker, cooking_volume: 0.3 } });
  await click(card, "studio-ha-quiet");
  assert.deepEqual(plain(calls)[0], [
    "media_player",
    "volume_set",
    { entity_id: "media_player.kitchen", volume_level: 0.3 },
  ]);
});

test("setConfig accepts keep, tolerates other volumes and rejects non-boolean flags", () => {
  const { card } = setup();
  card.setConfig({ type: "custom:mealie-atelier-card", cooking_volume: "keep" });
  assert.equal(card._config.cooking_volume, "keep");
  // Dashboards from before 0.18.0 may hold any value: it is clamped or falls back, never rejected.
  card.setConfig({ type: "custom:mealie-atelier-card", cooking_volume: "loud" });
  card.setConfig({ type: "custom:mealie-atelier-card", cooking_volume: 3 });
  assert.throws(() => card.setConfig({ cooking_timer_speaker: "yes" }), /cooking_timer_speaker/);
  assert.throws(() => card.setConfig({ cooking_auto_read: 1 }), /cooking_auto_read/);
});

test("a finished timer is announced once on the speaker with the timer name", async () => {
  const { card, calls } = setup({ config: { ...speaker, cooking_timer_speaker: true } });
  card._timerWatchSince = 0;
  card._timers = [{ id: "t-once", label: "Nudeln", deadline: Date.now() - 1000, done: false }];
  card._studio = {
    family: {
      session: { timers: [{ id: "t-once", name: "Nudeln", deadline: Date.now() - 1000 }] },
    },
  };
  card._tickTimers();
  card._tickTimers();
  await settle();
  assert.deepEqual(plain(calls), [
    [
      "tts",
      "speak",
      {
        entity_id: "tts.piper",
        media_player_entity_id: "media_player.kitchen",
        message: "Der Timer Nudeln ist abgelaufen.",
        language: "de",
        cache: false,
      },
    ],
  ]);
});

test("a shared timer seen only in the session is announced once", async () => {
  const { card, calls } = setup({ config: { ...speaker, cooking_timer_speaker: true } });
  card._timerWatchSince = 0;
  card._studio = {
    family: { session: { timers: [{ id: "t-shared", name: "Reis", deadline: Date.now() - 5 }] } },
  };
  card._tickTimers();
  card._tickTimers();
  await settle();
  assert.equal(calls.service.length, 1);
  assert.equal(plain(calls)[0][2].message, "Der Timer Reis ist abgelaufen.");
});

test("timers are not announced without the opt-in", async () => {
  const { card, calls } = setup({ config: speaker });
  card._timerWatchSince = 0;
  card._studio = {
    family: { session: { timers: [{ id: "t-off", name: "Reis", deadline: Date.now() - 5 }] } },
  };
  card._tickTimers();
  await settle();
  assert.equal(calls.service.length, 0);
});

test("an invalid volume behaves as before 0.18.0: fallback 0.18 and clamp to 1", async () => {
  for (const [volume, level] of [
    ["loud", 0.18],
    [3, 1],
  ]) {
    const { card, calls } = setup({ config: { ...speaker, cooking_volume: volume } });
    await click(card, "studio-ha-quiet");
    assert.equal(plain(calls)[0][2].volume_level, level);
  }
});

test("an unnamed shared timer is announced without the word undefined", async () => {
  const { card, calls } = setup({ config: { ...speaker, cooking_timer_speaker: true } });
  card._timerWatchSince = 0;
  card._studio = {
    family: { session: { timers: [{ id: "t-noname", deadline: Date.now() - 5 }] } },
  };
  card._tickTimers();
  await settle();
  assert.equal(plain(calls)[0][2].message, "Ein Timer ist abgelaufen.");
});

const settled = () => new Promise((r) => setTimeout(r, 30));
const spokenMessages = (calls) => plain(calls).map((c) => c[2].message);
const autoSetup = () => {
  const made = setup({ config: { ...speaker, cooking_auto_read: true } });
  made.card._autoReadSettleMs = 5;
  return made;
};

test("auto read speaks the first step on opening once it has settled", async () => {
  const { card, calls } = autoSetup();
  card._autoReadStep();
  await settled();
  assert.deepEqual(spokenMessages(calls), ["Mix"]);
});

test("joining a shared session at step N speaks only step N", async () => {
  const { card, calls } = autoSetup();
  card._detail.recipeInstructions = [{ text: "Mix" }, { text: "Bake" }, { text: "Serve" }];
  card._autoReadStep();
  card._cookIndex = 2;
  card._autoReadStep();
  await settled();
  assert.deepEqual(spokenMessages(calls), ["Serve"]);
});

test("three quick Next taps speak only the last step", async () => {
  const { card, calls } = autoSetup();
  card._detail.recipeInstructions = [{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }];
  card._autoReadStep();
  for (const index of [1, 2, 3]) {
    card._cookIndex = index;
    card._autoReadStep();
  }
  await settled();
  assert.deepEqual(spokenMessages(calls), ["d"]);
});

test("a re-render of the same step speaks nothing more", async () => {
  const { card, calls } = autoSetup();
  card._autoReadStep();
  await settled();
  card._autoReadStep();
  card._autoReadStep();
  await settled();
  assert.deepEqual(spokenMessages(calls), ["Mix"]);
});

test("closing cook mode before the step settles speaks nothing", async () => {
  const { card, calls } = autoSetup();
  card._autoReadStep();
  card._modal = "";
  card._autoReadStep();
  await settled();
  assert.equal(calls.service.length, 0);
});

test("disconnecting a visible card cancels the pending reading", async () => {
  const { card, calls } = autoSetup();
  card._autoReadStep();
  card._autoReadCancel();
  await settled();
  assert.equal(calls.service.length, 0);
});

test("auto read stays silent when off and reads again after cook mode reopens", async () => {
  const { card, calls } = setup({ config: speaker });
  card._autoReadSettleMs = 5;
  card._autoReadStep();
  await settled();
  assert.equal(calls.service.length, 0);
  card._config.cooking_auto_read = true;
  card._modal = "";
  card._autoReadStep();
  card._modal = "cook";
  card._autoReadStep();
  await settled();
  assert.equal(calls.service.length, 1);
});

test("a device choice overrides the card for auto read and the menu bar, and persists", () => {
  const stored = {};
  const storage = {
    getItem: (k) => stored[k] ?? null,
    setItem: (k, v) => (stored[k] = v),
    removeItem: (k) => delete stored[k],
  };
  const { card } = setup({ config: { cooking_auto_read: true, hide_menu: true }, storage });
  assert.equal(card._autoReadOn(), true);
  assert.equal(card._menuMode(), "hidden");
  card._setDesign("cooking_auto_read", false);
  card._setDesign("menu", "full");
  assert.equal(card._autoReadOn(), false);
  assert.equal(card._menuMode(), "full");
  assert.deepEqual(JSON.parse(stored["mealie-atelier:design"]), {
    cooking_auto_read: false,
    menu: "full",
  });
  card._setDesign("menu", "sideways");
  card._setDesign("cooking_auto_read", "yes");
  assert.equal(card._menuMode(), "full");
  assert.equal(card._autoReadOn(), false);
  card._local = {};
  assert.equal(card._autoReadOn(), true);
  assert.equal(card._menuMode(), "hidden");
});
