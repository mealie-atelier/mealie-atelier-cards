// The Videos section of the README against assets/videos/videos.json: every video has its card, its link, its alt
// text with length and title, and its written guide. The cards are rendered outside this repository.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const videos = JSON.parse(
  readFileSync(new URL("../assets/videos/videos.json", import.meta.url), "utf8"),
);
const raw =
  "https://raw.githubusercontent.com/mealie-atelier/mealie-atelier-cards/main/assets/videos/";

// 1823 -> "30:23", 3725 -> "1:02:05", as YouTube writes a length
const duration = (seconds) => {
  const h = Math.floor(seconds / 3600),
    m = Math.floor((seconds % 3600) / 60),
    s = seconds % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
};

test("duration is written as YouTube writes it", () => {
  assert.equal(duration(1823), "30:23");
  assert.equal(duration(60), "1:00");
  assert.equal(duration(3725), "1:02:05");
});

test("every video has a card file, a place in the Videos section and its guide", () => {
  const start = readme.indexOf("\n## Videos\n"),
    end = readme.indexOf("\n## Install\n");
  assert.ok(start > 0 && end > start, "the README has a Videos section right before Install");
  const section = readme.slice(start, end);
  assert.equal(videos.filter((v) => v.main).length, 1, "exactly one main video");
  for (const v of videos) {
    assert.match(v.id, /^[A-Za-z0-9_-]{11}$/);
    const file = readFileSync(new URL(`../assets/videos/${v.file}`, import.meta.url));
    assert.equal(file.toString("latin1", 8, 12), "WEBP", `${v.file} is a WebP`);
    assert.ok(file.length < 1_000_000, `${v.file} is under 1 MB`);
    assert.ok(
      section.includes(
        `<a href="https://www.youtube.com/watch?v=${v.id}"><img width="${v.main ? 760 : 380}" alt="Video on YouTube, ${duration(v.seconds)}, German: ${v.title}" src="${raw}${v.file}"></a>`,
      ),
      `${v.id}: card, link, alt text and width`,
    );
    assert.ok(section.includes(`<b>${v.label}</b>`), `${v.id}: its label`);
    assert.ok(
      section.includes(`<a href="${v.guide}">written guide</a>`),
      `${v.id}: its written guide`,
    );
  }
  const files = videos.map((v) => v.file).sort();
  assert.deepEqual(
    [...section.matchAll(/assets\/videos\/([\w-]+\.webp)/g)].map((m) => m[1]).sort(),
    files,
    "no card in the section without its entry",
  );
  assert.ok(readme.includes('<a href="#videos">Videos</a>'), "the jump links reach the section");
  const main = videos.find((v) => v.main);
  assert.ok(
    readme.includes(
      `<a href="https://www.youtube.com/watch?v=${main.id}"><img alt="Setup video, ${Math.round(main.seconds / 60)} minutes, German" src="https://img.shields.io/badge/video-${Math.round(main.seconds / 60)}%20min-FF0000`,
    ),
    "the badge names the main video and its length",
  );
  assert.ok(
    !existsSync(new URL("../assets/videos/video-cards.py", import.meta.url)),
    "the render tool stays outside the repository",
  );
});
