/**
 * Rules for turning a typed shopping line into a structured item with Mealie's ingredient parser.
 *
 * Mirrors the Bridge's `shopping_parse.py`; both are tested against one shared fixture whose
 * calibration cases are real answers of Mealie 3.31 to 581 typed lines (German and English seed
 * data). Mealie's average confidence is a poor guide on its own: it drops a remainder such as
 * "weich" (average 0.80) and fuzzily maps "Eis" to "Reis" at 0.97. So a parse is taken only when
 * every number and every word of the typed line is accounted for.
 */
export const PARSER = "nlp";
/**
 * Lowest confidence of the parts Mealie found (food, and unit and quantity when present). The
 * guards below decide correctness; this is a floor under them.
 */
export const PARSE_THRESHOLD = 0.7;
export const PARSE_TIMEOUT_MS = 4000;
export const QTY_MAX = 100000;
export const NOTE_MAX = 250;
/** A word this similar to a name counts as it ("Kartofeln"); shorter words must match exactly. */
export const SIMILARITY = 0.8;
export const SIMILAR_MIN_LENGTH = 6;

const ID = /^[A-Za-z0-9_-]{1,150}$/;
const FRACTIONS = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };
/** Every kind of space becomes one plain space first, identically in Python and JavaScript. */
const SPACE =
  /[ \t\n\r\f\v\x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+/g;
/** ASCII digits and five fractions only: a line with any other number sign ("٣", "²") stays text. */
const ODD_NUMBER = /[^\P{N}0-9½¼¾⅓⅔]/u;
const NUMBER = /[0-9]+ [0-9]+\/[0-9]+|[0-9]+ ?[½¼¾⅓⅔]|[0-9]+(?:[.,/][0-9]+)?|[½¼¾⅓⅔]/g;
/** Ranges, multipliers, percentages and alternatives have no single structured reading. */
const AMBIGUOUS =
  /[0-9] ?[-–] ?[0-9]|[0-9] ?[x×*] ?[0-9]|%|(?<!\p{L})(?:bis|oder|to|or)(?!\p{L})/iu;
const WORD = /\p{L}+/gu;
const FILLERS = new Set(["x", "ca", "je"]);
/** A typed plural of a name stored without one ("limes"); names of 3+ letters, so "Eis" is not "Ei". */
const PLURAL_ENDINGS = new Set(["s", "es", "n", "en", "e", "er"]);

const isNumber = (x) => typeof x === "number" && Number.isFinite(x);
const isId = (x) => typeof x === "string" && ID.test(x);
const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const words = (text) => [...text.matchAll(WORD)];
const numbers = (text) => [...text.matchAll(NUMBER)].map((m) => m[0]);

const squash = (text) =>
  String(text)
    .replace(SPACE, " ")
    .replace(/^ +| +$/g, "");
/** The line as it goes to the parser: one plain space, trimmed, decimal commas as points. */
export const normalizeTyped = (text) => squash(text).replace(/([0-9]),(?=[0-9])/g, "$1.");

function value(token) {
  const t = token.trim();
  if (t in FRACTIONS) return FRACTIONS[t];
  let m = /^([0-9]+) ?([½¼¾⅓⅔])$/.exec(t);
  if (m) return Number(m[1]) + FRACTIONS[m[2]];
  m = /^([0-9]+) ([0-9]+)\/([0-9]+)$/.exec(t);
  if (m) return Number(m[3]) ? Number(m[1]) + Number(m[2]) / Number(m[3]) : null;
  if (t.includes("/")) {
    const [top, bottom] = t.split("/").map(Number);
    return bottom ? top / bottom : null;
  }
  return Number(t.replace(",", "."));
}

function distance(a, b) {
  const x = [...a];
  const y = [...b];
  let previous = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const current = [i];
    for (let j = 1; j <= y.length; j++)
      current.push(
        Math.min(
          previous[j] + 1,
          current[j - 1] + 1,
          previous[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1),
        ),
      );
    previous = current;
  }
  return previous[y.length];
}

function names(entity, keys) {
  if (!isObject(entity)) return [];
  const found = keys.map((k) => entity[k]).filter((v) => typeof v === "string" && squash(v));
  if (Array.isArray(entity.aliases))
    for (const alias of entity.aliases)
      if (isObject(alias) && typeof alias.name === "string" && squash(alias.name))
        found.push(alias.name);
  return found;
}

function matches(word, candidates) {
  const w = word.toLowerCase();
  const length = [...w].length;
  for (const name of candidates) {
    const lowered = name.toLowerCase();
    const parts = [lowered.replace(/[^\p{L}\p{N}]/gu, ""), ...words(lowered).map((m) => m[0])];
    for (const part of parts) {
      if (w === part) return true;
      const partLength = [...part].length;
      if (partLength >= 3 && w.startsWith(part) && PLURAL_ENDINGS.has(w.slice(part.length)))
        return true;
      if (
        length >= SIMILAR_MIN_LENGTH &&
        1 - distance(w, part) / Math.max(length, partLength) >= SIMILARITY
      )
        return true;
    }
  }
  return false;
}

function typedInFull(name, typedWords) {
  const flat = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (typedWords.some((m) => matches(m[0], [flat]))) return true;
  const parts = words(name).map((m) => m[0]);
  return parts.length > 0 && parts.every((part) => typedWords.some((m) => matches(m[0], [part])));
}

/**
 * Reads a parser answer for the typed line. Returns {foodId, unitId, quantity, note, labelId}
 * (null for an absent unit or label) or null when the typed text must stay as it is.
 */
export function acceptParsed(typed, response) {
  if (typeof typed !== "string" || !isObject(response)) return null;
  const line = normalizeTyped(typed);
  if (AMBIGUOUS.test(line) || ODD_NUMBER.test(line)) return null;
  const { ingredient, confidence } = response;
  if (!isObject(ingredient) || !isObject(confidence)) return null;
  const food = ingredient.food;
  if (!isObject(food) || !isId(food.id)) return null;
  const unit = ingredient.unit ?? null;
  if (unit !== null && (!isObject(unit) || !isId(unit.id))) return null;
  const quantity = ingredient.quantity ?? 0;
  if (!isNumber(quantity) || quantity < 0 || quantity > QTY_MAX) return null;
  let note = typeof ingredient.note === "string" ? normalizeTyped(ingredient.note) : "";
  if (ODD_NUMBER.test(note)) return null;

  const scores = [confidence.food];
  if (unit !== null) scores.push(confidence.unit);
  if (quantity) scores.push(confidence.quantity);
  if (!scores.every(isNumber) || Math.min(...scores) < PARSE_THRESHOLD) return null;

  // Every number of the line is the quantity or sits in Mealie's note.
  const outside = numbers(line);
  for (const n of numbers(note)) {
    const at = outside.indexOf(n);
    if (at >= 0) outside.splice(at, 1);
  }
  if (outside.length > 1) return null;
  if (outside.length) {
    const v = value(outside[0]);
    if (v === null || Math.abs(v - quantity) > 1e-6) return null;
  } else if (quantity) return null;

  // The food Mealie chose must be typed in full: not a near miss of a shorter word ("Eis" is not
  // "Reis") and not one part of a longer name ("Kohl" is not "Rot-Kohl").
  const foodNames = names(food, ["name", "pluralName"]);
  const typedWords = words(line);
  if (!foodNames.some((name) => typedInFull(name, typedWords))) return null;

  // Every other word is the unit, in Mealie's note, or set apart (after a comma, inside
  // parentheses, before the amount), and then it joins the note. A loose word could change what
  // the food is, so the line stays text.
  const all = foodNames.concat(
    names(unit, ["name", "pluralName", "abbreviation", "pluralAbbreviation"]),
  );
  const noteWords = new Set(words(note).map((m) => m[0].toLowerCase()));
  const firstNumber = line.search(/[0-9½¼¾⅓⅔]/);
  const rest = [];
  for (const m of typedWords) {
    const word = m[0];
    const lower = word.toLowerCase();
    if (FILLERS.has(lower) || noteWords.has(lower) || matches(word, all)) continue;
    const before = line.slice(0, m.index);
    const end = m.index + word.length;
    const apart =
      before.includes(",") ||
      before.split("(").length > before.split(")").length ||
      (firstNumber >= 0 && end <= firstNumber);
    if (!apart) return null;
    rest.push(line[end] === "." ? `${word}.` : word);
  }
  if (rest.length) note = `${note} ${rest.join(" ")}`.replace(/^ +| +$/g, "");
  // Code points, as Python's len() counts them.
  if ([...note].length > NOTE_MAX) return null;
  return {
    foodId: food.id,
    unitId: unit ? unit.id : null,
    quantity,
    note,
    labelId: isId(food.labelId) ? food.labelId : null,
  };
}
