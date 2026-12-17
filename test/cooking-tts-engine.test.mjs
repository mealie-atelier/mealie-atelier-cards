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

test("an engine without a media player plays the engine audio in the browser", async () => {
  const { card, calls } = setup({ config: { cooking_tts_engine: "tts.piper" } });
  await click(card, "studio-read-step");
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.api[0])), [
    "POST",
    "tts_get_url",
    { engine_id: "tts.piper", message: "Mix", language: "de" },
  ]);
  assert.equal(calls.spoken.length, 0);
  assert.equal(calls.audio[0].src, "https://ha.local/api/tts_proxy/abc.mp3");
});

test("an engine with a media player speaks on the speaker", async () => {
  const { card, calls } = setup({
    config: { cooking_tts_engine: "tts.piper", cooking_media_player: "media_player.kitchen" },
  });
  await click(card, "studio-read-step");
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.service[0])), [
    "tts",
    "speak",
    {
      entity_id: "tts.piper",
      media_player_entity_id: "media_player.kitchen",
      message: "Mix",
      language: "de",
      cache: false,
    },
  ]);
  assert.equal(calls.api.length, 0);
  assert.equal(calls.spoken.length, 0);
});

test("a failing engine falls back to the device voice once with a flash", async () => {
  const { card, calls } = setup({
    config: { cooking_tts_engine: "tts.piper" },
    callApi: async () => {
      throw Error("offline");
    },
  });
  await click(card, "studio-read-step");
  await settle();
  assert.equal(calls.spoken.length, 1);
  assert.equal(card.flashes.length, 1);
  assert.equal(card.flashes[0][0], card.t("studioTtsFallback"));
});

test("an invalid engine entity uses the device voice without a flash", async () => {
  const { card, calls } = setup({ config: { cooking_tts_engine: "sensor.nope" } });
  await click(card, "studio-read-step");
  await settle();
  assert.equal(calls.api.length, 0);
  assert.equal(calls.spoken.length, 1);
  assert.equal(card.flashes.length, 0);
});

test("a second press stops the engine audio", async () => {
  const { card, calls } = setup({ config: { cooking_tts_engine: "tts.piper" } });
  await click(card, "studio-read-step");
  await settle();
  await click(card, "studio-read-step");
  assert.equal(calls.audio[0].paused, true);
  assert.equal(card._readSpeaking, false);
  assert.equal(calls.spoken.length, 0);
});

test("the engine text is capped at 1200 characters", async () => {
  const { card, calls } = setup({ config: { cooking_tts_engine: "tts.piper" } });
  card._detail.recipeInstructions = [{ text: "x".repeat(3000) }];
  await click(card, "studio-read-step");
  await settle();
  assert.equal(calls.api[0][2].message.length, 1200);
});

test("speaking on the speaker leaves the button free and never stops the player's music", async () => {
  const { card, calls } = setup({
    config: { cooking_tts_engine: "tts.piper", cooking_media_player: "media_player.kitchen" },
  });
  await click(card, "studio-read-step");
  await settle();
  assert.equal(card._readSpeaking, false);
  card._stopReading();
  assert.deepEqual(
    calls.service.map((c) => `${c[0]}.${c[1]}`),
    ["tts.speak"],
  );
});

test("the cook tools have no separate speaker button: read aloud already uses the speaker", () => {
  const { card } = setup({
    config: { cooking_tts_engine: "tts.piper", cooking_media_player: "media_player.kitchen" },
  });
  const html = card._modalHtml();
  assert.ok(html.includes('data-action="studio-read-step"'));
  assert.ok(!html.includes("studio-ha-tts"));
});
