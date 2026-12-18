import assert from "node:assert/strict";
import test from "node:test";
import { loadCards, makeCard } from "./support/card-harness.mjs";

function setup({ config = {}, callApi, callService } = {}) {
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

test("setConfig accepts keep and rejects other volume strings and non-boolean flags", () => {
  const { card } = setup();
  card.setConfig({ type: "custom:mealie-atelier-card", cooking_volume: "keep" });
  assert.equal(card._config.cooking_volume, "keep");
  assert.throws(() => card.setConfig({ cooking_volume: "loud" }), /cooking_volume/);
  assert.throws(() => card.setConfig({ cooking_volume: 3 }), /cooking_volume/);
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

test("auto read speaks each new step once and not on a re-render", async () => {
  const { card, calls } = setup({ config: { ...speaker, cooking_auto_read: true } });
  card._detail.recipeInstructions = [{ text: "Mix" }, { text: "Bake" }];
  card._autoReadStep();
  card._autoReadStep();
  card._cookIndex = 1;
  card._autoReadStep();
  card._autoReadStep();
  await settle();
  assert.deepEqual(
    plain(calls).map((c) => c[2].message),
    ["Mix", "Bake"],
  );
});

test("auto read cancels a reading in progress when the step changes", async () => {
  const { card, calls } = setup({ config: { cooking_auto_read: true } });
  card._detail.recipeInstructions = [{ text: "Mix" }, { text: "Bake" }];
  card._autoReadStep();
  const cancelsBefore = calls.cancels;
  card._cookIndex = 1;
  card._autoReadStep();
  assert.ok(calls.cancels > cancelsBefore);
  assert.equal(calls.spoken.at(-1).text, "Bake");
});

test("auto read stays silent when off and reads again after cook mode reopens", async () => {
  const { card, calls } = setup({ config: speaker });
  card._autoReadStep();
  assert.equal(calls.service.length, 0);
  card._config.cooking_auto_read = true;
  card._modal = "";
  card._autoReadStep();
  card._modal = "cook";
  card._autoReadStep();
  await settle();
  assert.equal(calls.service.length, 1);
});
